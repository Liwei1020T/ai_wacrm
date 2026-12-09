begin;

create table app_private.waha_contacts (
  session_name text not null references app_private.waha_connections(session_name) on delete cascade,
  chat_id text not null check (chat_id ~ '^[0-9]+@(c[.]us|lid)$'),
  contact_id uuid not null unique references public.contacts(id) on delete cascade,
  primary key (session_name, chat_id)
);
alter table app_private.waha_contacts enable row level security;
revoke all on app_private.waha_contacts from public, anon, authenticated;

create or replace function public.record_waha_webhook_event(p_event jsonb)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  binding app_private.waha_connections%rowtype;
  owner_id uuid;
  crm_contact_id uuid;
  crm_conversation_id uuid;
  crm_message_id uuid;
begin
  select * into binding from app_private.waha_connections
  where session_name = p_event->>'session' and enabled for update;
  if not found then return false; end if;

  insert into app_private.waha_webhook_events (
    session_name, account_id, provider_message_id, event_kind, event_status, payload
  ) values (
    binding.session_name, binding.account_id, p_event->>'providerMessageId',
    p_event->>'kind', coalesce(p_event->>'status', ''), p_event
  )
  on conflict do nothing;
  if not found or p_event->>'kind' <> 'inbound' then return true; end if;

  select a.owner_user_id into strict owner_id from public.accounts a where a.id = binding.account_id;
  select w.contact_id into crm_contact_id from app_private.waha_contacts w
  join public.contacts c on c.id = w.contact_id and c.account_id = binding.account_id
  where w.session_name = binding.session_name and w.chat_id = p_event->>'chatId';
  if not found then
    insert into public.contacts(user_id, account_id, phone)
    values (owner_id, binding.account_id, '') returning id into crm_contact_id;
    insert into app_private.waha_contacts(session_name, chat_id, contact_id)
    values (binding.session_name, p_event->>'chatId', crm_contact_id);
  end if;

  insert into public.conversations(user_id, account_id, contact_id)
  values (owner_id, binding.account_id, crm_contact_id) on conflict (account_id, contact_id) do nothing;
  select id into strict crm_conversation_id from public.conversations
  where account_id = binding.account_id and contact_id = crm_contact_id;

  insert into public.messages(conversation_id, sender_type, content_type, content_text, message_id, status, created_at)
  values (crm_conversation_id, 'customer', 'text', p_event->>'text', p_event->>'providerMessageId',
          'delivered', to_timestamp((p_event->>'timestamp')::double precision))
  on conflict (conversation_id, message_id) do nothing
  returning id into crm_message_id;

  if crm_message_id is not null then
    insert into app_private.inbound_processing_events(message_id, conversation_id, account_id)
    values (crm_message_id, crm_conversation_id, binding.account_id) on conflict (message_id) do nothing;
    perform public.bump_conversation_on_inbound(crm_conversation_id, p_event->>'text');
    update public.conversations set status = 'open' where id = crm_conversation_id and status = 'closed';
  end if;
  return true;
end;
$$;

commit;
