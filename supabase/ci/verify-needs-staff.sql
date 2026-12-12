-- 123: a staff reply (in the CRM or on the phone), closing, or resuming the AI ends "needs staff" and its open task.
begin;
do $$
declare
  u uuid := '00000000-0000-4000-8000-000000000123'; acc uuid; contact uuid; conv uuid; i int;
begin
  insert into auth.users(id, email, raw_app_meta_data) values (u, 'needs-staff@example.invalid', '{"invite_exempt":true}');
  select account_id into strict acc from public.profiles where user_id = u;
  insert into public.business_settings(account_id, new_conversation_mode) values (acc, 'AI');
  insert into public.contacts(user_id, account_id, phone) values (u, acc, '+60120000123') returning id into contact;
  insert into public.conversations(user_id, account_id, contact_id) values (u, acc, contact) returning id into conv;
  insert into app_private.waha_connections(session_name, account_id, enabled) values ('needs-staff', acc, false);
  insert into app_private.waha_contacts(session_name, chat_id, contact_id) values ('needs-staff', '60120000123@c.us', contact);

  for i in 1..4 loop
    update public.conversations set status = 'open', handling_mode = 'AI' where id = conv;
    if not app_private.request_handoff(conv, 'AGENT_REQUEST') then raise exception 'handoff % did not happen', i; end if;

    -- The AI's own notice and a failed staff send do not count as a person replying.
    insert into public.messages(conversation_id, sender_type, content_type, content_text, status)
    values (conv, 'bot', 'text', 'please wait', 'sent'), (conv, 'agent', 'text', 'not sent', 'failed');
    if (select handoff_reason from public.conversations where id = conv) is null then
      raise exception 'handoff cleared without a staff reply';
    end if;

    if i = 1 then
      insert into public.messages(conversation_id, sender_type, content_type, content_text, status)
      values (conv, 'agent', 'text', 'Hi, staff here', 'sent');
    elsif i = 2 then
      update public.conversations set status = 'closed' where id = conv;
    elsif i = 3 then
      update public.conversations set handling_mode = 'AI' where id = conv;
    else
      insert into app_private.waha_webhook_events(session_name, account_id, provider_message_id, event_kind, payload)
      values ('needs-staff', acc, 'true_60120000123@c.us_P', 'outbound', '{"chatId":"60120000123@c.us","source":"APP"}');
    end if;

    if (select handoff_reason from public.conversations where id = conv) is not null then
      raise exception 'case %: handoff still marked', i;
    end if;
    if exists (select 1 from public.action_items where ref_id = conv and kind = 'HANDOFF' and resolved_at is null) then
      raise exception 'case %: handoff task still open', i;
    end if;
  end loop;
end;
$$;
rollback;
