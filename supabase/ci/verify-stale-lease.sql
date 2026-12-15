begin;

-- A message that arrives during a turn must not leave the conversation locked until the lease expires.
do $$
declare
  fixture_user uuid := gen_random_uuid();
  fixture_contact uuid := gen_random_uuid();
  fixture_conversation uuid := gen_random_uuid();
  fixture_account uuid;
  pending app_private.conversation_pending%rowtype;
  first_token uuid;
begin
  insert into auth.users(id, email, raw_app_meta_data)
  values (fixture_user, fixture_user || '@example.invalid', '{"invite_exempt":true}');
  select account_id into strict fixture_account from public.profiles where user_id = fixture_user;
  insert into public.contacts (id, user_id, account_id, phone)
  values (fixture_contact, fixture_user, fixture_account, 'stale-lease-test');
  insert into public.conversations (id, user_id, account_id, contact_id)
  values (fixture_conversation, fixture_user, fixture_account, fixture_contact);
  update public.conversations set handling_mode = 'AI' where id = fixture_conversation;

  -- Revision 1 is due and claimed.
  with m as (insert into public.messages (conversation_id, sender_type, content_type)
             values (fixture_conversation, 'customer', 'text') returning id)
  insert into app_private.inbound_processing_events (message_id, conversation_id, account_id, received_at)
  select m.id, fixture_conversation, fixture_account, statement_timestamp() - interval '1 minute' from m;
  select * into strict pending from app_private.claim_pending_conversation();
  if pending.conversation_id <> fixture_conversation or pending.attempt_count <> 1 then
    raise exception 'Revision 1 was not claimed: %', pending;
  end if;
  first_token := pending.lease_token;

  -- Revision 2 arrives while the model answers revision 1.
  with m as (insert into public.messages (conversation_id, sender_type, content_type)
             values (fixture_conversation, 'customer', 'text') returning id)
  insert into app_private.inbound_processing_events (message_id, conversation_id, account_id, received_at)
  select m.id, fixture_conversation, fixture_account, statement_timestamp() from m;

  -- A wrong token releases nothing.
  perform app_private.release_stale_lease(fixture_conversation, gen_random_uuid(), 1);
  if (select lease_token from app_private.conversation_pending where conversation_id = fixture_conversation) <> first_token then
    raise exception 'A foreign token released the lease';
  end if;

  -- The finished answer to revision 1 is refused and the lease is released, attempt given back.
  set local role service_role;
  if public.apply_agent_turn(fixture_conversation, first_token, 1,
      '{"reply":"Hello","language":"en","interest":null}'::jsonb) then
    raise exception 'A stale answer was applied';
  end if;
  reset role;
  select * into strict pending from app_private.conversation_pending where conversation_id = fixture_conversation;
  if pending.lease_token is not null or pending.lease_until is not null or pending.attempt_count <> 0
    or pending.completed_revision <> 0 or pending.message_revision <> 2 then
    raise exception 'Stale apply did not release the lease: %', pending;
  end if;
  if exists (select from app_private.ai_reply_outbox where conversation_id = fixture_conversation) then
    raise exception 'A stale answer was staged';
  end if;

  -- Revision 2 is claimed as soon as it is due, not a minute later.
  update app_private.conversation_pending set next_run_at = statement_timestamp() - interval '1 second'
  where conversation_id = fixture_conversation;
  select * into strict pending from app_private.claim_pending_conversation();
  if pending.conversation_id <> fixture_conversation or pending.message_revision <> 2 then
    raise exception 'Revision 2 was not claimed after the release';
  end if;

  -- An aborted turn (watchdog) whose revision moved on is released by fail, with no backoff.
  with m as (insert into public.messages (conversation_id, sender_type, content_type)
             values (fixture_conversation, 'customer', 'text') returning id)
  insert into app_private.inbound_processing_events (message_id, conversation_id, account_id, received_at)
  select m.id, fixture_conversation, fixture_account, statement_timestamp() from m;
  set local role service_role;
  if public.fail_conversation_work(fixture_conversation, pending.lease_token, 2) then
    raise exception 'A stale failure was recorded';
  end if;
  reset role;
  select * into strict pending from app_private.conversation_pending where conversation_id = fixture_conversation;
  if pending.lease_token is not null or pending.attempt_count <> 0
    or pending.next_run_at > statement_timestamp() + interval '4 seconds' then
    raise exception 'Stale failure did not release without backoff: %', pending;
  end if;

  -- A current failure still backs off as before.
  update app_private.conversation_pending set next_run_at = statement_timestamp() - interval '1 second'
  where conversation_id = fixture_conversation;
  select * into strict pending from app_private.claim_pending_conversation();
  set local role service_role;
  if not public.fail_conversation_work(fixture_conversation, pending.lease_token, 3) then
    raise exception 'A current failure was not recorded';
  end if;
  reset role;
  select * into strict pending from app_private.conversation_pending where conversation_id = fixture_conversation;
  if pending.lease_token is not null or pending.attempt_count <> 1 or pending.next_run_at <= statement_timestamp() then
    raise exception 'Current failure lost its backoff: %', pending;
  end if;
end;
$$;

rollback;
