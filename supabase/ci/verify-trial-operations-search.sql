begin;

do $$
declare
  owner_id uuid := 'b4100000-0000-4000-8000-000000000001';
  other_id uuid := 'b4100000-0000-4000-8000-000000000002';
  account_id uuid;
  other_account uuid;
  first_contact uuid;
  waha_contact uuid;
  lid_contact uuid;
  first_chat uuid;
  waha_chat uuid;
  action uuid;
  tag uuid;
begin
  insert into auth.users(id, email, raw_app_meta_data) values
    (owner_id, 'trial-operations@example.invalid', '{"invite_exempt":true}'),
    (other_id, 'trial-operations-other@example.invalid', '{"invite_exempt":true}');
  select p.account_id into strict account_id from public.profiles p where p.user_id = owner_id;
  select p.account_id into strict other_account from public.profiles p where p.user_id = other_id;

  insert into public.contacts(user_id, account_id, phone) values (owner_id, account_id, '+60123456789') returning id into first_contact;
  insert into public.contacts(user_id, account_id, phone) values (owner_id, account_id, '') returning id into waha_contact;
  insert into public.contacts(user_id, account_id, phone) values (owner_id, account_id, '') returning id into lid_contact;
  insert into app_private.waha_connections(session_name, account_id, enabled) values ('trial-operations-fixture', account_id, true);
  insert into app_private.waha_contacts(session_name, chat_id, contact_id) values
    ('trial-operations-fixture', '60129876543@c.us', waha_contact),
    ('trial-operations-fixture', '60129876543@lid', lid_contact);
  insert into public.conversations(user_id, account_id, contact_id) values (owner_id, account_id, first_contact) returning id into first_chat;
  insert into public.conversations(user_id, account_id, contact_id) values (owner_id, account_id, waha_contact) returning id into waha_chat;
  insert into public.conversations(user_id, account_id, contact_id) values (owner_id, account_id, lid_contact);
  if (select array_agg(conversation_id) from public.find_conversations_by_phone(account_id, array['3456789'])) is distinct from array[first_chat]
    or (select array_agg(conversation_id) from public.find_conversations_by_phone(account_id, array['60129876543'])) is distinct from array[waha_chat]
    or exists (select from public.find_conversations_by_phone(other_account, array['60129876543', '60123456789']))
    or exists (select from public.find_conversations_by_phone(account_id, array['%'])) then
    raise exception 'Phone lookup returned an invalid match';
  end if;
  insert into public.tags(user_id, account_id, name)
    values (owner_id, account_id, 'Follow-up') returning id into tag;
  insert into public.contact_tags(contact_id, tag_id) values (first_contact, tag);
  update public.contacts set company = ' Academy ' where id = first_contact;
  update public.conversations set unread_count = 1, last_message_at = now() - interval '1 minute'
    where id = first_chat;
  with newer_contacts as (
    insert into public.contacts(user_id, account_id, phone)
    select owner_id, account_id, '+6012' || lpad(n::text, 7, '0')
    from generate_series(1, 101) n returning id
  )
  insert into public.conversations(user_id, account_id, contact_id, last_message_at)
    select owner_id, account_id, id, now() from newer_contacts;
  if exists (select from public.find_conversations_by_phone(account_id, array['6012'])
      where conversation_id = first_chat)
    or (select array_agg(conversation_id)
      from public.find_conversations_by_phone(account_id, array['6012'], 'unread', array[tag], 'Academy'))
      is distinct from array[first_chat] then
    raise exception 'Phone results were truncated before applying Inbox filters';
  end if;

  if has_function_privilege('authenticated', 'public.find_conversations_by_phone(uuid,text[],text,uuid[],text)', 'EXECUTE')
    or has_function_privilege('authenticated', 'public.record_trial_task_outcome(uuid,uuid,uuid,text,text)', 'EXECUTE') then
    raise exception 'Browser role can execute a private RPC';
  end if;

  insert into public.action_items(account_id, kind, ref_id) values (account_id, 'REPLY_FAILED', gen_random_uuid()) returning id into action;
  begin
    perform public.record_trial_task_outcome(account_id, other_id, action, 'DELIVERED', null);
    raise exception 'Foreign staff updated a task';
  exception when insufficient_privilege then null;
  end;
  perform public.record_trial_task_outcome(account_id, owner_id, action, 'FOLLOW_UP', ' Call again ');
  if not exists (select from public.trial_workbench(account_id, 'delivery', 0) as t
      where t.action_id = action and t.outcome = 'FOLLOW_UP' and t.note = 'Call again' and t.resolved_at is null) then
    raise exception 'Follow-up disappeared from open tasks';
  end if;
  perform public.record_trial_task_outcome(account_id, owner_id, action, 'CONTACTED', 'Reached parent');
  if exists (select from public.trial_workbench(account_id, 'delivery', 0) as t where t.action_id = action)
    or (select count(*) from public.trial_workbench(account_id, 'history', 0) as t
      where t.action_id = action and t.resolved_at is not null
      and (t.outcome, t.note) in (('FOLLOW_UP', 'Call again'), ('CONTACTED', 'Reached parent'))) <> 2 then
    raise exception 'Task completion failed to preserve outcome history';
  end if;
  begin
    perform public.record_trial_task_outcome(account_id, owner_id, action, 'DELIVERED', null);
    raise exception 'Closed task accepted another result';
  exception when no_data_found then null;
  end;
end;
$$;

rollback;
