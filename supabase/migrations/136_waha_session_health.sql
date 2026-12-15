begin;

-- The worker reads each enabled session's status from WAHA every 30 s (read only; the session config is untouched).
-- NULL until the first check. A session not WORKING for 60 s raises one open CHANNEL_DOWN item per session.
alter table app_private.waha_connections
  add column session_status text,
  add column status_since timestamptz,
  add column status_checked_at timestamptz;

create function public.waha_session_names()
returns setof text language sql stable security definer set search_path = '' as $$
  select session_name from app_private.waha_connections where enabled order by session_name;
$$;
revoke all on function public.waha_session_names() from public, anon, authenticated;
grant execute on function public.waha_session_names() to service_role;

create function public.record_waha_session_status(p_session text, p_status text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  c app_private.waha_connections%rowtype;
begin
  if btrim(coalesce(p_status, '')) = '' then raise exception 'Missing status'; end if;
  update app_private.waha_connections w set
    status_since = case when w.session_status is distinct from p_status then clock_timestamp() else w.status_since end,
    session_status = p_status,
    status_checked_at = clock_timestamp()
  where w.session_name = p_session and w.enabled
  returning * into c;
  if not found then return; end if;
  if p_status = 'WORKING' then
    update public.action_items set resolved_at = now()
    where account_id = c.account_id and kind = 'CHANNEL_DOWN' and ref_id = md5(c.session_name)::uuid and resolved_at is null;
  elsif c.status_since <= clock_timestamp() - interval '60 seconds' then
    perform app_private.raise_action(c.account_id, 'CHANNEL_DOWN', md5(c.session_name)::uuid, c.session_name || ': ' || p_status);
  end if;
end $$;
revoke all on function public.record_waha_session_status(text, text) from public, anon, authenticated;
grant execute on function public.record_waha_session_status(text, text) to service_role;

create or replace function public.worker_queue_metrics()
returns jsonb language sql stable security definer set search_path = '' as $$
  with jobs as (
    select count(*) filter (where p.dead_lettered_at is not null) as dead,
      min(p.next_run_at) filter (where p.dead_lettered_at is null and c.handling_mode = 'AI') as oldest
    from app_private.conversation_pending p
    join public.conversations c on c.id = p.conversation_id
    where p.completed_revision < p.message_revision
  ), sends as (
    select min(o.created_at) filter (where o.status = 'PENDING') as oldest
    from app_private.ai_reply_outbox o
    where o.status = 'PENDING'
  ), unknowns as (
    select count(*) as total from public.action_items
    where resolved_at is null and kind in ('REPLY_UNKNOWN', 'NOTIFICATION_UNKNOWN')
  ), coach as (
    select min(n.created_at) as oldest from public.coach_notifications n where n.status = 'PENDING'
  ), channels as (
    select count(*) as down from app_private.waha_connections w
    where w.enabled and w.session_status <> 'WORKING' and w.status_since <= statement_timestamp() - interval '60 seconds'
  )
  select jsonb_build_object(
    'deadLetterCount', jobs.dead, 'unknownDeliveryCount', unknowns.total, 'channelDownCount', channels.down,
    'oldestConversationSeconds', greatest(0, extract(epoch from (statement_timestamp() - jobs.oldest)))::integer,
    'oldestSendSeconds', greatest(0, extract(epoch from (statement_timestamp() - sends.oldest)))::integer,
    'oldestCoachSendSeconds', greatest(0, extract(epoch from (statement_timestamp() - coach.oldest)))::integer
  )
  from jobs cross join sends cross join unknowns cross join coach cross join channels;
$$;

-- Same as 132, plus channelDown: the first session of this account that has not been WORKING for 60 s.
create or replace function public.reception_health(p_account uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not coalesce(public.is_account_member(p_account,'admin'),false) then return null; end if;
  return (
    with pending as (
      select p.dead_lettered_at is not null as dead,
        coalesce(p.lease_until>statement_timestamp(),false) as busy,p.next_run_at as due
      from app_private.conversation_pending p
      join public.conversations c on c.id=p.conversation_id
      where c.account_id=p_account and c.handling_mode='AI' and c.status<>'closed'
        and p.completed_revision<p.message_revision
    ), outbound as (
      select created_at,false as coach from app_private.ai_reply_outbox
        where account_id=p_account and status in ('PENDING','PROCESSING')
      union all
      select created_at,true from public.coach_notifications
        where account_id=p_account and status in ('PENDING','PROCESSING')
    ), test_jobs as (
      select conversation_id from public.ai_test_questions
      where account_id=p_account and status in ('PENDING','PROCESSING')
    )
    select jsonb_build_object(
      'pulseSeconds',(select jsonb_object_agg(job,greatest(0,extract(epoch from statement_timestamp()-polled_at)::int))
        from app_private.worker_pulses),
      'dispatchEnabled',(select dispatch_enabled from app_private.worker_pulses where job='conversation'),
      'queued',(select count(*) from pending where not dead and not busy),
      'working',(select count(*) from pending where not dead and busy),
      'dead',(select count(*) from pending where dead),
      'oldestDueSeconds',(select greatest(0,extract(epoch from statement_timestamp()-min(due))::int)
        from pending where not dead and not busy),
      'replies',(select count(*) from outbound where not coach),
      'coaches',(select count(*) from outbound where coach),
      'oldestSendSeconds',(select greatest(0,extract(epoch from statement_timestamp()-min(created_at))::int) from outbound),
      'drafts',(select count(*) from test_jobs where conversation_id is not null),
      'tests',(select count(*) from test_jobs where conversation_id is null),
      'unknown',(select count(*) from public.action_items where account_id=p_account and resolved_at is null
        and kind in ('REPLY_UNKNOWN','NOTIFICATION_UNKNOWN')),
      'today',(select count(*) from app_private.ai_turn_log where account_id=p_account
        and created_at>=date_trunc('day',now() at time zone 'Asia/Kuala_Lumpur') at time zone 'Asia/Kuala_Lumpur'),
      'dailyLimit',(select daily_ai_turn_limit from public.business_settings where account_id=p_account),
      'lastAccepted',(select max(created_at) from public.agent_attempts
        where account_id=p_account and purpose='dispatch' and result='SENT'),
      'channelDown',(select w.session_status from app_private.waha_connections w
        where w.account_id=p_account and w.enabled and w.session_status<>'WORKING'
          and w.status_since<=statement_timestamp()-interval '60 seconds'
        order by w.session_name limit 1)
    )
  );
end $$;

notify pgrst, 'reload schema';
commit;
