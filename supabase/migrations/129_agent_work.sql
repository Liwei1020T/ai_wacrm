begin;

CREATE FUNCTION public.claim_agent_work()
 RETURNS TABLE(conversation_id uuid, lease_token uuid, message_revision bigint, confirmation text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare
  job app_private.conversation_pending%rowtype;
  conversation public.conversations%rowtype;
  turn_limit int;
  dead record;
  outcome text;
begin
  select * into job from app_private.claim_pending_conversation();

  for dead in
    select p.conversation_id as id from app_private.conversation_pending p
    join public.conversations c on c.id = p.conversation_id
    where p.dead_lettered_at is not null and c.handling_mode = 'AI' limit 20
  loop
    perform app_private.request_handoff(dead.id, 'AI_UNAVAILABLE');
  end loop;

  if job.conversation_id is null then return; end if;
  select * into conversation from public.conversations c where c.id = job.conversation_id;
  if app_private.is_coach_contact(conversation.contact_id) then
    perform app_private.request_handoff(conversation.id, 'COACH_CONTACT');
    update app_private.ai_reply_outbox o set status = 'SKIPPED'
    where o.conversation_id = conversation.id and o.status = 'PENDING';
    return;
  end if;
  if conversation.handling_mode <> 'AI' or conversation.status='closed' then return; end if;
  -- Explicit pause always wins. Ordinary quota exhaustion must not block an already authorised transaction.
  select s.daily_ai_turn_limit into turn_limit from public.business_settings s
    where s.account_id = conversation.account_id;
  if turn_limit is distinct from 0 then
    outcome := public.try_confirm_draft(conversation.id,job.lease_token,job.message_revision);
    if outcome <> 'NONE' then
      begin
        insert into public.agent_attempts(account_id,conversation_id,revision,purpose,result,elapsed_ms,policy)
        values(conversation.account_id,conversation.id,job.message_revision,'decision',outcome,0,'v2');
      exception when others then null;
      end;
      return query select job.conversation_id,job.lease_token,job.message_revision,outcome;
      return;
    end if;
  end if;
  -- Serialise the count-then-insert per account, so concurrent workers cannot overshoot the limit.
  perform pg_advisory_xact_lock(hashtextextended('ai_turn_budget:' || conversation.account_id::text, 0));
  select s.daily_ai_turn_limit into turn_limit from public.business_settings s
    where s.account_id = conversation.account_id;
  if turn_limit is not null and (select count(*) from app_private.ai_turn_log l where l.account_id = conversation.account_id
      and l.created_at >= date_trunc('day', now() at time zone 'Asia/Kuala_Lumpur') at time zone 'Asia/Kuala_Lumpur')
      >= turn_limit then
    perform app_private.request_handoff(conversation.id, 'AI_BUDGET');
    return;
  end if;
  insert into app_private.ai_turn_log(account_id, conversation_id) values (conversation.account_id, conversation.id);
  return query select job.conversation_id, job.lease_token, job.message_revision,'NONE'::text;
end;
$function$;
revoke all on function public.claim_agent_work() from public, anon, authenticated;
grant execute on function public.claim_agent_work() to service_role;

alter table app_private.ai_reply_outbox add column offered_sessions jsonb, add column quoted_plan jsonb;

create or replace function public.apply_agent_turn(
  p_conversation_id uuid, p_lease_token uuid, p_message_revision bigint, p_turn jsonb
)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  conversation public.conversations%rowtype;
  outbox uuid;
  draft_action text := p_turn #>> '{draft,action}';
begin
  select * into conversation from public.conversations where id = p_conversation_id for update;
  if p_turn->>'handoff' is not null then
    perform 1 from app_private.conversation_pending where conversation_id = p_conversation_id
      and lease_token = p_lease_token and lease_until > statement_timestamp()
      and message_revision = p_message_revision for update;
    if not found then return false; end if;
  else
    outbox := app_private.stage_ai_reply(p_conversation_id, p_lease_token, p_message_revision, p_turn->>'reply');
    if outbox is null then return false; end if;
    if p_turn ? 'offers' or p_turn ? 'quoted' then
      update app_private.ai_reply_outbox set offered_sessions=p_turn->'offers', quoted_plan=p_turn->'quoted' where id=outbox;
    end if;
  end if;

  insert into app_private.customer_memories as m (contact_id, account_id, language, interest)
  values (conversation.contact_id, conversation.account_id, p_turn->>'language', p_turn->>'interest')
  on conflict (contact_id) do update set language = coalesce(excluded.language, m.language),
    interest = coalesce(excluded.interest, m.interest), updated_at = now();

  update app_private.booking_drafts set status = case when draft_action is null then 'COLLECTING' else 'EXPIRED' end
  where conversation_id = p_conversation_id
    and status = any (case when draft_action is null then array['AWAITING_CONFIRMATION']
      else array['COLLECTING', 'AWAITING_CONFIRMATION'] end);
  if draft_action is not null and outbox is not null then
    insert into app_private.booking_drafts
      (account_id, conversation_id, action_type, status, fields, success_text, ownership_version,
       confirmation_outbound_id, expires_at)
    values (conversation.account_id, conversation.id, draft_action,
      case when (p_turn #>> '{draft,ready}')::boolean then 'AWAITING_CONFIRMATION' else 'COLLECTING' end,
      p_turn #> '{draft,fields}', coalesce(p_turn #>> '{draft,successText}', ''), conversation.ownership_version,
      outbox, least(now() + interval '24 hours', coalesce((select s.start_at from public.class_sessions s
        where s.id = nullif(p_turn #>> '{draft,fields,sessionId}', '')::uuid
          and s.account_id = conversation.account_id), now() + interval '24 hours')));
  end if;
  if p_turn->>'handoff' is not null then
    perform app_private.request_handoff(p_conversation_id, p_turn->>'handoff');
  end if;
  begin
    insert into public.agent_attempts(account_id,conversation_id,revision,purpose,result,elapsed_ms,policy)
    values(conversation.account_id,conversation.id,p_message_revision,'decision',
      case when p_turn->>'handoff' is not null then 'handoff'
        when p_turn ? 'offers' then 'options queued'
        when p_turn #>> '{draft,ready}' = 'true' then 'summary queued'
        when draft_action is not null then 'collecting' else 'reply queued' end,
      0,'v2');
  exception when others then null;
  end;
  return true;
end;
$$;

create function public.agent_offers(p_conversation_id uuid)
returns jsonb language sql stable security definer set search_path='' as $$
 -- Preserve order across a fee question about the offered list. Any other reply invalidates it.
 with recent as (
   select o.message_revision, o.offered_sessions, o.quoted_plan from app_private.ai_reply_outbox o
   join public.conversations c on c.id=o.conversation_id and c.ownership_version=o.ownership_version
   where o.conversation_id=p_conversation_id and o.kind='REPLY'
     and o.status in ('SENT','DELIVERED') and o.sent_at>now()-interval '24 hours'
 ), latest as (
   select * from recent where quoted_plan is null order by message_revision desc limit 1
 )
 select l.offered_sessions from latest l
 where not exists(select from recent q where q.message_revision>l.message_revision
   and not (l.offered_sessions @> jsonb_build_array(q.quoted_plan)))
$$;
revoke all on function public.agent_offers(uuid) from public,anon,authenticated;
grant execute on function public.agent_offers(uuid) to service_role;

create function public.claim_ai_task(p_draft boolean)
returns setof public.ai_test_questions language plpgsql security definer set search_path = '' as $$
begin
  update public.ai_test_questions set status = 'FAILED', answered_at = now()
  where status in ('PENDING', 'PROCESSING') and created_at < now() - interval '10 minutes';
  return query
  update public.ai_test_questions q set status = 'PROCESSING', claimed_at = now()
  where q.id = (select t.id from public.ai_test_questions t
    where (t.conversation_id is not null) = p_draft and
      (t.status = 'PENDING' or (t.status = 'PROCESSING' and t.claimed_at < now() - interval '2 minutes'))
    order by t.created_at for update skip locked limit 1)
  returning q.*;
end $$;
revoke all on function public.claim_ai_task(boolean) from public,anon,authenticated;
grant execute on function public.claim_ai_task(boolean) to service_role;
notify pgrst,'reload schema';
commit;
