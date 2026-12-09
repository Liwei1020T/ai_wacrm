begin;

create function public.claim_conversation_work()
returns table (conversation_id uuid, lease_token uuid, message_revision bigint)
language sql security definer set search_path = '' as $$
  select p.conversation_id, p.lease_token, p.message_revision
  from app_private.claim_pending_conversation() p;
$$;

create function public.stage_conversation_reply(
  p_conversation_id uuid, p_lease_token uuid, p_message_revision bigint, p_reply_text text
)
returns uuid
language sql security definer set search_path = '' as $$
  select app_private.stage_ai_reply(p_conversation_id, p_lease_token, p_message_revision, p_reply_text);
$$;

create function public.fail_conversation_work(
  p_conversation_id uuid, p_lease_token uuid, p_message_revision bigint
)
returns boolean
language sql security definer set search_path = '' as $$
  select app_private.fail_pending_conversation(p_conversation_id, p_lease_token, p_message_revision);
$$;

revoke all on function public.claim_conversation_work() from public, anon, authenticated;
revoke all on function public.stage_conversation_reply(uuid, uuid, bigint, text) from public, anon, authenticated;
revoke all on function public.fail_conversation_work(uuid, uuid, bigint) from public, anon, authenticated;
grant execute on function public.claim_conversation_work() to service_role;
grant execute on function public.stage_conversation_reply(uuid, uuid, bigint, text) to service_role;
grant execute on function public.fail_conversation_work(uuid, uuid, bigint) to service_role;
notify pgrst, 'reload schema';

commit;
