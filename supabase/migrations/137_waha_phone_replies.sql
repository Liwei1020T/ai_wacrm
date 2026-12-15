begin;

-- 137 · Replies typed on the WhatsApp phone reach the Inbox and the AI context (SPEC §9: staff public replies are
-- synced). Until now they only switched the chat to staff handling (079, 123) and were never saved.
-- Same function as 117 except the outbound APP branch.

create or replace function public.record_waha_webhook_event(p_event jsonb)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  binding app_private.waha_connections%rowtype;
  owner_id uuid;
  crm_contact_id uuid;
  crm_conversation_id uuid;
  crm_message_id uuid;
  push_name text := nullif(left(btrim(coalesce(p_event->>'pushName', '')), 100), '');
  sender_phone text := case when p_event->>'phone' ~ '^\d{6,15}$' then p_event->>'phone' end;
  v_media_url text;
  v_content_type text := 'text';
  body text := p_event->>'text';
  preview text := p_event->>'text';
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
  if not found then return true; end if;

  -- A reply typed on the phone: saved as a staff message of a chat the CRM already knows (its takeover trigger
  -- has already run). Echoes of CRM and AI sends (source API) are recorded by their own paths.
  if p_event->>'kind' = 'outbound' and p_event->>'source' = 'APP'
    and nullif(btrim(coalesce(p_event->>'text', '')), '') is not null and p_event->>'timestamp' ~ '^\d{1,12}$' then
    select c.id into crm_conversation_id
    from app_private.waha_contacts w
    join public.conversations c on c.contact_id = w.contact_id and c.account_id = binding.account_id
    where w.session_name = binding.session_name and w.chat_id = p_event->>'chatId';
    if found then
      insert into public.messages(conversation_id, sender_type, content_type, content_text, message_id, status, created_at)
      values (crm_conversation_id, 'agent', 'text', left(p_event->>'text', 4096), p_event->>'providerMessageId', 'sent',
              to_timestamp((p_event->>'timestamp')::double precision))
      on conflict (conversation_id, message_id) do nothing
      returning id into crm_message_id;
      if crm_message_id is not null then
        update public.conversations
        set last_message_text = left(p_event->>'text', 500),
            last_message_at = greatest(coalesce(last_message_at, '-infinity'), to_timestamp((p_event->>'timestamp')::double precision))
        where id = crm_conversation_id;
      end if;
    end if;
    return true;
  end if;
  if p_event->>'kind' <> 'inbound' then return true; end if;

  -- Only an object the webhook stored for this account counts as an attachment.
  if p_event->>'mediaUrl' like '/api/whatsapp/chat-media/account-' || binding.account_id || '/%'
    and p_event->>'contentType' in ('image', 'video', 'audio', 'document') then
    v_media_url := p_event->>'mediaUrl';
    v_content_type := p_event->>'contentType';
    body := nullif(btrim(coalesce(p_event->>'caption', '')), '');
    preview := coalesce(body, '[' || v_content_type || ']');
  end if;

  -- The number may already belong to another contact (for example one created from Meta).
  if sender_phone is not null and exists (
    select 1 from public.contacts
    where account_id = binding.account_id and phone_normalized = sender_phone
  ) then
    sender_phone := null;
  end if;

  select a.owner_user_id into strict owner_id from public.accounts a where a.id = binding.account_id;
  select w.contact_id into crm_contact_id from app_private.waha_contacts w
  join public.contacts c on c.id = w.contact_id and c.account_id = binding.account_id
  where w.session_name = binding.session_name and w.chat_id = p_event->>'chatId';
  if not found then
    insert into public.contacts(user_id, account_id, phone, name)
    values (owner_id, binding.account_id, coalesce(sender_phone, ''), push_name)
    returning id into crm_contact_id;
    insert into app_private.waha_contacts(session_name, chat_id, contact_id)
    values (binding.session_name, p_event->>'chatId', crm_contact_id);
  elsif push_name is not null or sender_phone is not null then
    update public.contacts c
    set name = coalesce(nullif(btrim(c.name), ''), push_name),
        phone = case when coalesce(c.phone, '') = '' then coalesce(sender_phone, c.phone) else c.phone end
    where c.id = crm_contact_id
      and ((nullif(btrim(c.name), '') is null and push_name is not null)
        or (coalesce(c.phone, '') = '' and sender_phone is not null));
  end if;

  insert into public.conversations(user_id, account_id, contact_id)
  values (owner_id, binding.account_id, crm_contact_id) on conflict (account_id, contact_id) do nothing;
  select id into strict crm_conversation_id from public.conversations
  where account_id = binding.account_id and contact_id = crm_contact_id;
  -- Lock the conversation before the pending row (taken by the inbound trigger), like the worker does.
  perform 1 from public.conversations where id = crm_conversation_id for update;

  insert into public.messages(conversation_id, sender_type, content_type, content_text, media_url, media_type,
                              message_id, status, created_at)
  values (crm_conversation_id, 'customer', v_content_type, body, v_media_url,
          case when v_media_url is not null then left(p_event->>'mediaType', 100) end,
          p_event->>'providerMessageId', 'delivered', to_timestamp((p_event->>'timestamp')::double precision))
  on conflict (conversation_id, message_id) do nothing
  returning id into crm_message_id;

  if crm_message_id is not null then
    insert into app_private.inbound_processing_events(message_id, conversation_id, account_id)
    values (crm_message_id, crm_conversation_id, binding.account_id) on conflict (message_id) do nothing;
    perform public.bump_conversation_on_inbound(crm_conversation_id, preview);
    update public.conversations set status = 'open' where id = crm_conversation_id and status = 'closed';
  end if;
  return true;
end;
$$;

notify pgrst, 'reload schema';
commit;
