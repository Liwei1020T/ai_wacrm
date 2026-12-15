begin;

-- A successful poll, including an empty one, proves that the loop can reach the database.
-- Only these shared loop timestamps are host-wide. No tenant labels or conversation data here.
create table app_private.worker_pulses (
  job text primary key check (job in ('conversation','dispatch','coach','test-questions','inbox-drafts')),
  polled_at timestamptz not null,
  dispatch_enabled boolean not null
);
alter table app_private.worker_pulses enable row level security;
revoke all on app_private.worker_pulses from public,anon,authenticated;

create function public.worker_pulse(p_job text,p_dispatch_enabled boolean)
returns void language sql security definer set search_path='' as $$
  insert into app_private.worker_pulses values(p_job,clock_timestamp(),p_dispatch_enabled)
  on conflict (job) do update set polled_at=excluded.polled_at, dispatch_enabled=excluded.dispatch_enabled;
$$;
revoke all on function public.worker_pulse(text,boolean) from public,anon,authenticated;
grant execute on function public.worker_pulse(text,boolean) to service_role;

-- The monitoring endpoint has global counts. Never expose it or its token to a browser.
create function public.reception_health(p_account uuid)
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
        where account_id=p_account and purpose='dispatch' and result='SENT')
    )
  );
end $$;
revoke all on function public.reception_health(uuid) from public,anon;
grant execute on function public.reception_health(uuid) to authenticated;

-- Activity supplies a particular event. Inbox requests the last ordinary reply turn.
-- Several reminders can share its revision, so a dispatch must always match its exact outbox row.
create function public.reception_timeline(p_conversation uuid,p_attempt bigint default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  acc uuid;
  anchor public.agent_attempts%rowtype;
  outbound app_private.ai_reply_outbox%rowtype;
  candidates uuid[];
  isolated boolean := false;
  events jsonb;
begin
  select account_id into acc from public.conversations where id=p_conversation;
  if acc is null or not coalesce(public.is_account_member(acc,'admin'),false) then return null; end if;
  select a.* into anchor from public.agent_attempts a
  where a.account_id=acc and a.conversation_id=p_conversation and a.revision is not null
    and a.purpose in ('auto','voice','decision','dispatch')
    and case when p_attempt is not null then a.id=p_attempt
      else a.purpose<>'dispatch' or exists(
        select from app_private.ai_reply_outbox o where o.id=a.outbox_id and o.account_id=acc
          and o.conversation_id=p_conversation and o.kind<>'TRIAL_REMINDER') end
  order by a.revision desc,a.created_at desc,a.id desc limit 1;
  if not found then return null; end if;

  select array_agg(o.id) into candidates from app_private.ai_reply_outbox o
    where o.account_id=acc and o.conversation_id=p_conversation and o.message_revision=anchor.revision
      and o.kind<>'TRIAL_REMINDER';
  if anchor.purpose='dispatch' then
    select o.* into outbound from app_private.ai_reply_outbox o
      where o.id=anchor.outbox_id and o.account_id=acc and o.conversation_id=p_conversation
        and o.message_revision=anchor.revision;
    isolated := outbound.id is null or outbound.kind='TRIAL_REMINDER' or cardinality(candidates) is distinct from 1;
  elsif cardinality(candidates)=1 then
    select * into outbound from app_private.ai_reply_outbox where id=candidates[1];
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'at',a.created_at,'stage',a.purpose,'result',a.result,'policy',a.policy,
    'model',coalesce(a.reported_model,a.requested_model),'tokens',a.tokens,'modelMs',a.model_ms,
    'elapsedMs',a.elapsed_ms,'contextMs',a.context_ms,'searchMs',a.search_ms,
    'transportMs',a.transport_ms,'receipt',a.receipt_status,
    'receiptMs',case when outbound.kind<>'TRIAL_REMINDER' then a.receipt_ms end
  ) order by a.created_at,a.id),'[]'::jsonb) into events
  from public.agent_attempts a where a.account_id=acc and a.conversation_id=p_conversation and a.revision=anchor.revision
    and (a.id=anchor.id or (not isolated and a.purpose in ('auto','voice','decision'))
      or (a.purpose='dispatch' and a.outbox_id=outbound.id));

  return jsonb_build_object(
    'revision',anchor.revision,'kind',outbound.kind,'status',outbound.status,
    'unlinked', (isolated and outbound.kind is distinct from 'TRIAL_REMINDER') or
      (outbound.id is null and coalesce(cardinality(candidates),0)>1),
    'received',case when outbound.kind<>'TRIAL_REMINDER' then outbound.received_at end,
    'due',case when outbound.kind<>'TRIAL_REMINDER' then outbound.due_at end,
    'claimed',case when outbound.kind<>'TRIAL_REMINDER' then outbound.claimed_at end,
    'queued',outbound.created_at,'sending',outbound.dispatch_started_at,'accepted',outbound.sent_at,
    'events',events);
end $$;
revoke all on function public.reception_timeline(uuid,bigint) from public,anon;
grant execute on function public.reception_timeline(uuid,bigint) to authenticated;

notify pgrst,'reload schema';
commit;
