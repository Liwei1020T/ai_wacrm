begin;

-- 138 · A reply whose send result is unknown (timeout, worker stopped, or the result could not be saved) was only an
-- action item: the Inbox and the AI history did not show what may have reached the customer. Now:
--   1. it appears in the chat at once as a bot message with status 'unknown' ("check the phone");
--   2. WAHA's echo of our own send (outbound, source API) with the same text in the same chat settles it: the outbox
--      row becomes SENT with the real message id, the message becomes 'sent' and the action item is resolved.
-- Nothing is ever resent. Echoes arrive within seconds of a send, possibly before the row turns UNKNOWN, so both
-- the UNKNOWN transition and each new echo try to settle.

alter table public.messages drop constraint messages_status_check;
alter table public.messages add constraint messages_status_check
  check (status in ('sending', 'sent', 'delivered', 'read', 'failed', 'unknown')) not valid;
alter table public.messages validate constraint messages_status_check;

create function app_private.settle_unknown_reply(p_id uuid)
returns boolean language plpgsql set search_path = '' as $$
declare
  r app_private.ai_reply_outbox%rowtype;
  e app_private.waha_webhook_events%rowtype;
  started timestamptz;
begin
  select * into r from app_private.ai_reply_outbox where id = p_id and status = 'UNKNOWN' for update;
  if not found then return false; end if;
  started := coalesce(r.dispatch_started_at, r.created_at);
  select ev.* into e
  from app_private.waha_webhook_events ev
  join app_private.waha_contacts w on w.session_name = ev.session_name and w.chat_id = ev.payload->>'chatId'
  join public.conversations c on c.contact_id = w.contact_id and c.id = r.conversation_id and c.account_id = r.account_id
  where ev.account_id = r.account_id and ev.event_kind = 'outbound' and ev.payload->>'source' = 'API'
    and regexp_replace(btrim(ev.payload->>'text'), '\s+', ' ', 'g') = regexp_replace(btrim(r.reply_text), '\s+', ' ', 'g')
    and ev.received_at between started - interval '5 seconds' and started + interval '30 minutes'
    -- Not an echo another reply or a staff send from the CRM already owns.
    and not exists (select from app_private.ai_reply_outbox o where o.provider_message_id = ev.provider_message_id)
    and not exists (select from public.messages m where m.conversation_id = r.conversation_id and m.message_id = ev.provider_message_id)
  order by ev.received_at
  limit 1;
  if not found then return false; end if;

  update app_private.ai_reply_outbox
  set status = 'SENT', provider_message_id = e.provider_message_id, receipt_waha_session = e.session_name,
      sent_at = coalesce(sent_at, e.received_at)
  where id = r.id;
  update public.messages set message_id = e.provider_message_id, status = 'sent'
  where conversation_id = r.conversation_id and message_id = 'unknown:' || r.id;
  update public.action_items set resolved_at = now()
  where account_id = r.account_id and kind = 'REPLY_UNKNOWN' and ref_id = r.id and resolved_at is null;
  return true;
end $$;

-- The chat shows the reply as unconfirmed, then tries to settle it from an echo that already arrived.
create function app_private.note_unknown_reply(p_id uuid)
returns void language plpgsql set search_path = '' as $$
declare
  r app_private.ai_reply_outbox%rowtype;
begin
  select * into r from app_private.ai_reply_outbox where id = p_id and status = 'UNKNOWN';
  if not found then return; end if;
  insert into public.messages(conversation_id, sender_type, content_type, content_text, message_id, status, ai_generated)
  values (r.conversation_id, 'bot', 'text', r.reply_text, 'unknown:' || r.id, 'unknown', true)
  on conflict (conversation_id, message_id) do nothing;
  update public.conversations set last_message_text = r.reply_text, last_message_at = now() where id = r.conversation_id;
  perform app_private.settle_unknown_reply(r.id);
end $$;

create function app_private.settle_unknown_on_echo()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  r record;
begin
  for r in
    select o.id from app_private.ai_reply_outbox o
    join public.conversations c on c.id = o.conversation_id and c.account_id = new.account_id
    join app_private.waha_contacts w on w.contact_id = c.contact_id
      and w.session_name = new.session_name and w.chat_id = new.payload->>'chatId'
    where o.status = 'UNKNOWN' and o.account_id = new.account_id
    order by o.created_at, o.id
  loop
    if app_private.settle_unknown_reply(r.id) then exit; end if;
  end loop;
  return null;
end $$;

create trigger settle_unknown_on_echo after insert on app_private.waha_webhook_events
for each row when (new.event_kind = 'outbound' and new.payload->>'source' = 'API' and new.payload ? 'text')
execute function app_private.settle_unknown_on_echo();

-- Same as 087, plus the unconfirmed message.
create or replace function app_private.expire_ai_reply_dispatches()
returns void language plpgsql set search_path = '' as $$
declare
  r record;
begin
  for r in
    with expired as (
      select id from app_private.ai_reply_outbox
      where status = 'PROCESSING' and dispatch_until <= statement_timestamp()
      order by dispatch_until, id
      for update skip locked
      limit 50
    )
    update app_private.ai_reply_outbox reply
    set status = 'UNKNOWN', dispatch_token = null, dispatch_until = null
    from expired where reply.id = expired.id
    returning reply.id, reply.account_id, reply.conversation_id
  loop
    perform app_private.raise_action(r.account_id, 'REPLY_UNKNOWN', r.id, r.conversation_id::text);
    perform app_private.note_unknown_reply(r.id);
  end loop;
end $$;

-- Same as 082, plus the unconfirmed message.
create or replace function public.finish_ai_dispatch_work(
  p_id uuid, p_token uuid, p_status text, p_provider_message_id text,
  p_waha_session text default null, p_meta_phone_number_id text default null
)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  reply app_private.ai_reply_outbox%rowtype;
begin
  if not app_private.finish_ai_reply(p_id, p_token, p_status, p_provider_message_id) then
    return false;
  end if;
  if p_status = 'SENT' then
    update app_private.ai_reply_outbox set receipt_waha_session = p_waha_session,
      receipt_meta_phone_number_id = p_meta_phone_number_id, sent_at = clock_timestamp()
    where id = p_id returning * into reply;
    insert into public.messages
      (conversation_id, sender_type, content_type, content_text, message_id, status, ai_generated)
    values (reply.conversation_id, 'bot', 'text', reply.reply_text, p_provider_message_id, 'sent', true)
    on conflict (conversation_id, message_id) do nothing;
    update public.conversations set last_message_text = reply.reply_text, last_message_at = now()
    where id = reply.conversation_id;
  else
    select * into reply from app_private.ai_reply_outbox where id = p_id;
    perform app_private.raise_action(reply.account_id, 'REPLY_' || p_status, reply.id, reply.conversation_id::text);
    if p_status = 'UNKNOWN' then perform app_private.note_unknown_reply(reply.id); end if;
  end if;
  return true;
end;
$$;

revoke all on function app_private.settle_unknown_reply(uuid), app_private.note_unknown_reply(uuid),
  app_private.settle_unknown_on_echo(), app_private.expire_ai_reply_dispatches() from public, anon, authenticated;

notify pgrst, 'reload schema';
commit;
