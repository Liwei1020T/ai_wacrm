begin;

create function public.claim_ai_dispatch_work()
returns table (id uuid, account_id uuid, conversation_id uuid, dispatch_token uuid, reply_text text)
language plpgsql security definer set search_path = '' as $$
declare
  candidate_id uuid;
begin
  perform app_private.expire_ai_reply_dispatches();
  select pending.id into candidate_id
  from app_private.ai_reply_outbox pending
  where pending.status = 'PENDING'
    and not exists (
      select from app_private.ai_reply_outbox active
      where active.conversation_id = pending.conversation_id and active.status = 'PROCESSING'
    )
  order by pending.created_at, pending.id limit 1;

  return query select r.id, r.account_id, r.conversation_id, r.dispatch_token, r.reply_text
  from app_private.claim_ai_reply(candidate_id) r;
end;
$$;

create function public.finish_ai_dispatch_work(
  p_id uuid, p_token uuid, p_status text, p_provider_message_id text
)
returns boolean
language sql security definer set search_path = '' as $$
  select app_private.finish_ai_reply(p_id, p_token, p_status, p_provider_message_id);
$$;

revoke all on function public.claim_ai_dispatch_work() from public, anon, authenticated;
revoke all on function public.finish_ai_dispatch_work(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.claim_ai_dispatch_work() to service_role;
grant execute on function public.finish_ai_dispatch_work(uuid, uuid, text, text) to service_role;
notify pgrst, 'reload schema';

commit;
