begin;

drop function public.claim_ai_dispatch_work();
create function public.claim_ai_dispatch_work()
returns table (
  id uuid, account_id uuid, conversation_id uuid, dispatch_token uuid, reply_text text,
  provider text, waha_session text, waha_chat_id text
)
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

  return query
    select r.id, r.account_id, r.conversation_id, r.dispatch_token, r.reply_text,
      case when w.contact_id is not null then
        case when binding.enabled and binding.account_id = r.account_id then 'WAHA' else null end
      when nullif(btrim(contact.phone), '') is not null or nullif(btrim(contact.wa_user_id), '') is not null
        then 'META'
      end,
      case when binding.enabled and binding.account_id = r.account_id then w.session_name end,
      case when binding.enabled and binding.account_id = r.account_id then w.chat_id end
    from app_private.claim_ai_reply(candidate_id) r
    join public.conversations c on c.id = r.conversation_id and c.account_id = r.account_id
    join public.contacts contact on contact.id = c.contact_id and contact.account_id = r.account_id
    left join app_private.waha_contacts w on w.contact_id = c.contact_id
    left join app_private.waha_connections binding on binding.session_name = w.session_name;
end;
$$;

revoke all on function public.claim_ai_dispatch_work() from public, anon, authenticated;
grant execute on function public.claim_ai_dispatch_work() to service_role;
notify pgrst, 'reload schema';

commit;
