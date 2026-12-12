-- 122_no_daily_ai_limit_by_default (owner decision, 11 December 2026)
--
-- No daily cap on AI turns unless an admin types one. Empty = no limit; 0 still pauses the AI.

alter table public.business_settings alter column daily_ai_turn_limit drop not null,
  alter column daily_ai_turn_limit drop default;
update public.business_settings set daily_ai_turn_limit = null where daily_ai_turn_limit = 200;

CREATE OR REPLACE FUNCTION public.claim_conversation_work()
 RETURNS TABLE(conversation_id uuid, lease_token uuid, message_revision bigint)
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
  return query select job.conversation_id, job.lease_token, job.message_revision;
end;
$function$;
notify pgrst, 'reload schema';
