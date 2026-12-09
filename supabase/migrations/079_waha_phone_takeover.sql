begin;

alter table app_private.conversation_ownership_audit
  alter column actor_id drop not null,
  add column source text not null default 'CRM',
  add column provider_message_id text,
  add constraint conversation_ownership_audit_source_check check (
    (source = 'CRM' and actor_id is not null and provider_message_id is null)
    or (source = 'WAHA_APP' and actor_id is null and provider_message_id is not null)
  );

create function app_private.take_over_on_waha_phone_reply()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  with changed as (
    update public.conversations c
    set handling_mode = 'HUMAN', ai_autoreply_disabled = true
    from app_private.waha_contacts contact
    where contact.session_name = new.session_name
      and contact.chat_id = new.payload->>'chatId'
      and c.contact_id = contact.contact_id and c.account_id = new.account_id
      and (c.handling_mode <> 'HUMAN' or not coalesce(c.ai_autoreply_disabled, false))
    returning c.id, c.account_id, c.ownership_version
  )
  insert into app_private.conversation_ownership_audit
    (account_id, conversation_id, handling_mode, ownership_version, source, provider_message_id)
  select account_id, id, 'HUMAN', ownership_version, 'WAHA_APP', new.provider_message_id
  from changed;
  return new;
end;
$$;

revoke all on function app_private.take_over_on_waha_phone_reply() from public, anon, authenticated;
create trigger take_over_on_waha_phone_reply
after insert on app_private.waha_webhook_events
for each row when (new.event_kind = 'outbound' and new.payload->>'source' = 'APP')
execute function app_private.take_over_on_waha_phone_reply();

commit;
