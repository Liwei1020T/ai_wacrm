begin;

CREATE OR REPLACE FUNCTION public.claim_agent_work()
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
    -- The claim must survive a failed confirmation. Only roll back the confirmation
    -- writes, then release this exact lease using the normal five-attempt policy.
    begin
      outcome := public.try_confirm_draft(conversation.id,job.lease_token,job.message_revision);
    exception when transaction_rollback or lock_not_available or insufficient_resources or operator_intervention then
      perform app_private.fail_pending_conversation(conversation.id,job.lease_token,job.message_revision);
      return;
    end;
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

-- Message revisions can be shared by ordinary replies and multiple reminders.
alter table public.agent_attempts add column outbox_id uuid
  references app_private.ai_reply_outbox(id) on delete set null;
create index agent_attempts_outbox on public.agent_attempts(outbox_id) where outbox_id is not null;

-- For legacy attempts only attach a message when the mapping is unambiguous.
-- A shared revision cannot tell us which text or receipt belonged to the attempt.
with legacy as (
  select account_id,conversation_id,message_revision,(array_agg(id))[1] as id,count(*) as matches
  from app_private.ai_reply_outbox
  group by account_id,conversation_id,message_revision
)
update public.agent_attempts a
set outbox_id=case when l.matches=1 then l.id end,
    receipt_status=case when l.matches=1 then a.receipt_status end,
    receipt_ms=case when l.matches=1 then a.receipt_ms end
from legacy l where a.purpose='dispatch' and a.account_id=l.account_id
 and a.conversation_id=l.conversation_id and a.revision=l.message_revision;

create or replace function app_private.track_dispatch() returns trigger language plpgsql set search_path='' as $$
declare t timestamptz:=clock_timestamp();
begin
 if new.status='PROCESSING' then new.dispatch_started_at:=t; end if;
 if old.status='SENT' and new.status in ('DELIVERED','FAILED') then
   update public.agent_attempts set receipt_ms=extract(epoch from t-new.received_at)*1000,receipt_status=new.status
    where outbox_id=new.id and account_id=new.account_id and conversation_id=new.conversation_id
     and purpose='dispatch' and result='SENT';
 end if;
 if old.status='PROCESSING' and new.status in ('SENT','UNKNOWN','FAILED') then
  insert into public.agent_attempts(account_id,conversation_id,revision,purpose,result,elapsed_ms,context_ms,policy,
   total_ms,debounce_ms,worker_wait_ms,transport_ms,first_reply,review_flags,outbox_id)
  values(new.account_id,new.conversation_id,new.message_revision,'dispatch',new.status,
   least(2147483647,extract(epoch from t-new.created_at)*1000),
   least(2147483647,extract(epoch from new.dispatch_started_at-new.created_at)*1000),'v3',
   extract(epoch from t-new.received_at)*1000,extract(epoch from new.due_at-new.received_at)*1000,
   extract(epoch from new.claimed_at-new.due_at)*1000,extract(epoch from t-new.dispatch_started_at)*1000,
   not exists(select from app_private.ai_reply_outbox prev where prev.conversation_id=new.conversation_id
    and prev.id<>new.id and prev.status in ('SENT','DELIVERED')),
   array_remove(array[
    case when length(new.reply_text)>1200 then 'Long reply' end,
    case when exists(select from (select prev.reply_text from app_private.ai_reply_outbox prev
      where prev.conversation_id=new.conversation_id and prev.id<>new.id and prev.status in ('SENT','DELIVERED')
      order by prev.created_at desc limit 1) last_reply where trim(last_reply.reply_text)=trim(new.reply_text))
      then 'Repeated reply' end,
    case when new.reply_text ~* '(sessionId|studentId|REQUEST_HANDOFF|PROPOSE_BOOKING|system prompt)' then 'Check internal wording' end
   ],null),new.id);
 end if;
 return new;
exception when others then return new;
end $$;

create or replace function public.reception_detail(p_conversation uuid, p_attempt bigint default null)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('reason',c.handoff_reason,'students',ctx->'students','bookings',ctx->'bookings',
  'memory',ctx->'memory','draft',ctx->'draft','familyHistory',ctx->'familyHistory',
  'brief',a.staff_brief,'attempt',a.id,'reply',o.reply_text,'notes',(select jsonb_agg(r.correction order by r.id desc)
    from public.reply_reviews r where r.attempt_id=a.id and r.account_id=c.account_id and r.category='Handoff'),
  'messages',(select jsonb_agg(x order by x.at) from (
    select m.id,m.created_at as at,m.sender_type as actor,left(m.content_text,600) as words
    from public.messages m where m.conversation_id=c.id and m.content_type='text'
     and (m.sender_type='customer' or (m.sender_type in ('agent','bot') and m.status in ('sent','read','delivered')))
     and m.created_at<=coalesce(o.created_at,now()) order by m.created_at desc limit 10) x))
 from public.conversations c
 cross join lateral public.get_agent_context(c.id) ctx
 left join lateral (select * from public.agent_attempts t where t.conversation_id=c.id and t.account_id=c.account_id
  and case when p_attempt is null then t.handoff_version=c.ownership_version and t.purpose='decision' and t.result='handoff'
   else t.id=p_attempt end order by t.id desc limit 1) a on true
 left join app_private.ai_reply_outbox o on o.conversation_id=c.id and o.id=a.outbox_id and o.account_id=c.account_id
 where c.id=p_conversation and public.is_account_member(c.account_id,'admin')
   and (p_attempt is null or (a.purpose='dispatch' and a.result='SENT' and o.id is not null))
$$;
revoke all on function public.reception_detail(uuid,bigint) from public,anon;
grant execute on function public.reception_detail(uuid,bigint) to authenticated;

-- Reject reviews when no sent message can be identified, including legacy collisions.
create policy require_review_message on public.reply_reviews as restrictive for insert to authenticated
 with check (category='Handoff' or exists (
   select from public.agent_attempts a where a.id=attempt_id and a.account_id=reply_reviews.account_id
    and a.outbox_id is not null));

commit;
