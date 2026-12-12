-- 123_needs_staff_and_waha_contacts
-- A chat the AI handed over "needs staff" until a person replies to it, closes it or gives it
-- back to the AI. conversations.handoff_reason is that signal; the open HANDOFF task follows it.

create or replace function app_private.clear_handoff_on_staff_reply()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.conversations set handoff_reason = null
  where id = new.conversation_id and handoff_reason is not null;
  return null;
end;
$$;

drop trigger if exists clear_handoff_on_staff_reply on public.messages;
create trigger clear_handoff_on_staff_reply after insert on public.messages
for each row when (new.sender_type = 'agent' and new.status is distinct from 'failed')
execute function app_private.clear_handoff_on_staff_reply();

create or replace function app_private.clear_handoff_on_close()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.handoff_reason := null;
  return new;
end;
$$;

drop trigger if exists clear_handoff_on_close on public.conversations;
create trigger clear_handoff_on_close before update of status on public.conversations
for each row when (new.status = 'closed' and old.status is distinct from 'closed')
execute function app_private.clear_handoff_on_close();

create or replace function app_private.resolve_handoff_task()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.action_items set resolved_at = now()
  where account_id = new.account_id and kind = 'HANDOFF' and ref_id = new.id and resolved_at is null;
  return null;
end;
$$;

-- Not "update of handoff_reason": the ownership trigger also clears it from inside another update.
drop trigger if exists resolve_handoff_task on public.conversations;
create trigger resolve_handoff_task after update on public.conversations
for each row when (old.handoff_reason is not null and new.handoff_reason is null)
execute function app_private.resolve_handoff_task();

-- A reply typed on the phone is not saved as a message, so it needs its own rule (see 079).
create or replace function app_private.clear_handoff_on_phone_reply()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.conversations c set handoff_reason = null
  from app_private.waha_contacts contact
  where contact.session_name = new.session_name
    and contact.chat_id = new.payload->>'chatId'
    and c.contact_id = contact.contact_id and c.account_id = new.account_id
    and c.handoff_reason is not null;
  return null;
end;
$$;

drop trigger if exists clear_handoff_on_phone_reply on app_private.waha_webhook_events;
create trigger clear_handoff_on_phone_reply after insert on app_private.waha_webhook_events
for each row when (new.event_kind = 'outbound' and new.payload->>'source' = 'APP')
execute function app_private.clear_handoff_on_phone_reply();

-- The caller's contacts that are reached through WAHA: Meta's 24-hour window does not apply to them.
create or replace function public.waha_contact_ids()
returns uuid[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(w.contact_id), '{}')
  from app_private.waha_contacts w
  join public.contacts c on c.id = w.contact_id
  where c.account_id = (select p.account_id from public.profiles p where p.user_id = auth.uid());
$$;

revoke all on function public.waha_contact_ids() from public, anon;
grant execute on function public.waha_contact_ids() to authenticated;
