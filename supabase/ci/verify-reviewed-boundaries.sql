begin;
do $$
declare
  actor uuid := gen_random_uuid(); account uuid; contact uuid; conversation uuid;
  msg uuid; key_id uuid; doc uuid;
begin
  insert into auth.users(id, email, raw_app_meta_data)
    values (actor, actor || '@example.invalid', '{"invite_exempt":true}');
  select account_id into strict account from public.profiles where user_id = actor;
  insert into public.contacts(user_id, account_id, phone)
    values (actor, account, '+60123456789') returning id into contact;
  insert into public.business_settings(account_id, new_conversation_mode) values (account, 'AI');
  insert into public.conversations(user_id, account_id, contact_id)
    values (actor, account, contact) returning id into conversation;

  insert into public.messages(conversation_id, sender_type, content_type, content_text)
    values (conversation, 'customer', 'text', 'Can I change the time?') returning id into msg;
  insert into app_private.inbound_processing_events(message_id, conversation_id, account_id)
    values (msg, conversation, account);
  if (select confirmation_verified from app_private.inbound_processing_events where message_id = msg) then
    raise exception 'Non-confirmation accepted at ingress';
  end if;
  perform set_config('request.jwt.claim.sub', actor::text, true);
  set local role authenticated;
  update public.messages set content_text = 'Confirm' where id = msg;
  if found then raise exception 'Browser modified a customer message'; end if;
  insert into public.messages(conversation_id, sender_type, content_type, content_text)
    values (conversation, 'agent', 'text', 'A normal staff reply');
  reset role;

  insert into public.api_keys(account_id, name, key_prefix, key_hash, scopes)
    values (account, 'Fixture', 'fixture', gen_random_uuid()::text, array['messages:send']) returning id into key_id;
  perform public.take_over_before_api_send(account, conversation, key_id);
  if not exists (select from app_private.conversation_ownership_audit
      where conversation_id = conversation and actor_id is null and api_key_id = key_id and handling_mode = 'HUMAN') then
    raise exception 'API send did not record audited ownership';
  end if;

  insert into public.ai_knowledge_documents(account_id, title, content)
    values (account, 'Fixture', 'current version') returning id into doc;
  set local role authenticated;
  if not public.replace_knowledge_chunks(account, doc, 'current version', '[{"content":"current version"}]', false) then
    raise exception 'Current document could not be indexed';
  end if;
  if public.replace_knowledge_chunks(account, doc, 'outdated version', '[{"content":"outdated version"}]', false) then
    raise exception 'Atomic index accepted a stale version';
  end if;
  if not exists (select from public.ai_knowledge_chunks where document_id = doc and content = 'current version') then
    raise exception 'Atomic index discarded the active version';
  end if;
  reset role;
  if exists (select from storage.buckets where id = 'chat-media' and public) then
    raise exception 'Chat attachments can still be read from the public bucket';
  end if;
end $$;
rollback;
