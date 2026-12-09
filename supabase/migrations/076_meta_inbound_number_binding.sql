begin;

alter table public.messages add column meta_phone_number_id text;
alter table app_private.inbound_processing_events add column meta_phone_number_id text;
create index inbound_processing_events_conversation_received_idx
  on app_private.inbound_processing_events (conversation_id, received_at desc, message_id desc);

create or replace function app_private.record_inbound_processing_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into app_private.inbound_processing_events (message_id, conversation_id, account_id, meta_phone_number_id)
  values (
    new.id,
    new.conversation_id,
    (select account_id from public.conversations where id = new.conversation_id),
    new.meta_phone_number_id
  );
  return new;
end;
$$;



drop function public.claim_ai_dispatch_work();
create function public.claim_ai_dispatch_work()
returns table (
  id uuid, account_id uuid, conversation_id uuid, dispatch_token uuid, reply_text text,
  provider text, waha_session text, waha_chat_id text, meta_phone_number_id text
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
      when inbound.meta_phone_number_id is not null
        and (nullif(btrim(contact.phone), '') is not null or nullif(btrim(contact.wa_user_id), '') is not null)
        then 'META'
      end,
      case when binding.enabled and binding.account_id = r.account_id then w.session_name end,
      case when binding.enabled and binding.account_id = r.account_id then w.chat_id end,
      inbound.meta_phone_number_id
    from app_private.claim_ai_reply(candidate_id) r
    join public.conversations c on c.id = r.conversation_id and c.account_id = r.account_id
    join public.contacts contact on contact.id = c.contact_id and contact.account_id = r.account_id
    left join app_private.waha_contacts w on w.contact_id = c.contact_id
    left join app_private.waha_connections binding on binding.session_name = w.session_name
    left join lateral (
      select e.meta_phone_number_id
      from app_private.inbound_processing_events e
      where e.conversation_id = c.id and e.account_id = r.account_id
      order by e.received_at desc, e.message_id desc limit 1
    ) inbound on w.contact_id is null;
end;
$$;

revoke all on function public.claim_ai_dispatch_work() from public, anon, authenticated;
grant execute on function public.claim_ai_dispatch_work() to service_role;
notify pgrst, 'reload schema';

commit;
