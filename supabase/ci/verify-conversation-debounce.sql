begin;

do $$
declare
  fixture_user uuid := gen_random_uuid();
  fixture_contact uuid := gen_random_uuid();
  fixture_conversation uuid := gen_random_uuid();
  fixture_account uuid;
  fixture_message uuid;
  pending app_private.conversation_pending%rowtype;
  previous_token uuid;
  first_at timestamptz := statement_timestamp() - interval '1 day';
  offset_seconds integer;
  attempt_number integer;
  outbound app_private.ai_reply_outbox%rowtype;
  dispatch_work record;
  next_outbound_id uuid;
begin
  insert into auth.users(id, email, raw_app_meta_data)
  values (fixture_user, fixture_user || '@example.invalid', '{"invite_exempt":true}');
  select account_id into strict fixture_account
  from public.profiles where user_id = fixture_user;
  insert into public.contacts (id, user_id, account_id, phone)
  values (fixture_contact, fixture_user, fixture_account, 'debounce-test');
  insert into public.conversations (id, user_id, account_id, contact_id)
  values (fixture_conversation, fixture_user, fixture_account, fixture_contact);
  update public.conversations set handling_mode = 'AI' where id = fixture_conversation;

  -- Insert deterministic times in reverse order for the final two events.
  foreach offset_seconds in array array[0, 2, 10, 7] loop
    insert into public.messages (conversation_id, sender_type, content_type)
    values (fixture_conversation, 'customer', 'text')
    returning id into fixture_message;
    insert into app_private.inbound_processing_events
      (message_id, conversation_id, account_id, received_at)
    values (fixture_message, fixture_conversation, fixture_account,
            first_at + make_interval(secs => offset_seconds));

    select * into strict pending from app_private.conversation_pending
    where conversation_id = fixture_conversation;
    if offset_seconds = 0 and pending.next_run_at <> first_at + interval '4 seconds' then
      raise exception 'Initial event did not schedule four seconds later';
    elsif offset_seconds = 2 and pending.next_run_at <> first_at + interval '6 seconds' then
      raise exception 'Second event did not move the debounce deadline';
    end if;
  end loop;

  if pending.next_run_at <> first_at + interval '12 seconds'
    or pending.first_pending_at <> first_at
    or pending.last_message_at <> first_at + interval '10 seconds'
    or pending.message_revision <> 4 then
    raise exception 'Unexpected final debounce state: %', pending;
  end if;

  select * into strict pending from app_private.claim_pending_conversation();
  if pending.conversation_id <> fixture_conversation or pending.lease_token is null then
    raise exception 'Due conversation was not leased';
  end if;
  previous_token := pending.lease_token;
  if exists (select from app_private.claim_pending_conversation()
             where conversation_id = fixture_conversation) then
    raise exception 'Active lease was claimed twice';
  end if;

  update app_private.conversation_pending set lease_until = statement_timestamp()
  where conversation_id = fixture_conversation;
  select * into strict pending from app_private.claim_pending_conversation();
  if pending.lease_token = previous_token
    or app_private.finish_pending_conversation(fixture_conversation, previous_token, 4)
    or app_private.finish_pending_conversation(fixture_conversation, pending.lease_token, 3) then
    raise exception 'Expired lease or stale revision was accepted';
  end if;
  if not app_private.finish_pending_conversation(fixture_conversation, pending.lease_token, 4) then
    raise exception 'Fresh lease could not finish';
  end if;
  if exists (select from app_private.claim_pending_conversation()
             where conversation_id = fixture_conversation) then
    raise exception 'Completed revision was claimed again';
  end if;

  insert into public.messages (conversation_id, sender_type, content_type)
  values (fixture_conversation, 'customer', 'text') returning id into fixture_message;
  insert into app_private.inbound_processing_events
    (message_id, conversation_id, account_id, received_at)
  values (fixture_message, fixture_conversation, fixture_account, statement_timestamp());
  select * into strict pending from app_private.conversation_pending
  where conversation_id = fixture_conversation;
  if pending.message_revision <> 5 or pending.completed_revision <> 4
    or pending.first_pending_at <> statement_timestamp()
    or pending.next_run_at <> statement_timestamp() + interval '4 seconds' then
    raise exception 'A completed conversation did not start a fresh debounce window';
  end if;

  update app_private.conversation_pending set next_run_at = statement_timestamp()
  where conversation_id = fixture_conversation;
  select * into strict pending from app_private.claim_pending_conversation();
  update public.conversations set handling_mode = 'HUMAN' where id = fixture_conversation;
  if (select ownership_version from public.conversations where id = fixture_conversation) <> 2
    or app_private.finish_pending_conversation(fixture_conversation, pending.lease_token, 5)
    or exists (select from app_private.claim_pending_conversation()
               where conversation_id = fixture_conversation) then
    raise exception 'Human takeover did not invalidate or block the lease';
  end if;
  update public.conversations set handling_mode = 'AI' where id = fixture_conversation;
  select * into strict pending from app_private.claim_pending_conversation();
  if pending.message_revision <> 5 or pending.lease_token is null then
    raise exception 'Resume did not retain the pending message';
  end if;

  perform set_config('request.jwt.claim.sub', fixture_user::text, true);
  set local role authenticated;
  if not exists (select from public.conversations where id = fixture_conversation) then
    raise exception 'Fixture owner could not see its conversation';
  end if;
  begin
    update public.conversations set handling_mode = 'HUMAN' where id = fixture_conversation;
    raise exception 'Browser role changed conversation ownership';
  exception when insufficient_privilege then
    null;
  end;
  reset role;

  set local role service_role;
  if (select ownership_version from public.set_conversation_ownership(
      fixture_account, fixture_conversation, fixture_user, 3, 'HUMAN')) <> 4 then
    raise exception 'Admin command did not advance ownership';
  end if;
  perform public.set_conversation_ownership(
    fixture_account, fixture_conversation, fixture_user, 4, 'HUMAN');
  begin
    perform public.set_conversation_ownership(
      fixture_account, fixture_conversation, fixture_user, 3, 'AI');
    raise exception 'Admin command accepted stale version';
  exception when sqlstate 'PT409' then
    null;
  end;
  begin
    perform public.set_conversation_ownership(
      gen_random_uuid(), fixture_conversation, fixture_user, 4, 'AI');
    raise exception 'Admin command accepted mismatched account';
  exception when insufficient_privilege then
    null;
  end;
  reset role;
  if (select count(*) from app_private.conversation_ownership_audit
      where conversation_id = fixture_conversation and actor_id = fixture_user
        and ownership_version = 4 and handling_mode = 'HUMAN') <> 1 then
    raise exception 'Admin command did not write exactly one audit event';
  end if;

  update public.conversations set handling_mode = 'AI' where id = fixture_conversation;
  select * into strict pending from app_private.claim_pending_conversation();
  set local role service_role;
  perform public.take_over_before_manual_send(fixture_account, fixture_conversation, fixture_user);
  perform public.take_over_before_manual_send(fixture_account, fixture_conversation, fixture_user);
  reset role;
  if not exists (select from public.conversations where id = fixture_conversation
                 and handling_mode = 'HUMAN' and ownership_version = 6 and ai_autoreply_disabled)
    or app_private.finish_pending_conversation(fixture_conversation, pending.lease_token, 5)
    or (select count(*) from app_private.conversation_ownership_audit
        where conversation_id = fixture_conversation and ownership_version = 6) <> 1 then
    raise exception 'Manual send did not fence ownership exactly once';
  end if;

  update public.conversations set handling_mode = 'AI' where id = fixture_conversation;
  update app_private.conversation_pending set attempt_count = 0
  where conversation_id = fixture_conversation;
  for attempt_number in 1..5 loop
    update app_private.conversation_pending set next_run_at = statement_timestamp()
    where conversation_id = fixture_conversation;
    select * into strict pending from app_private.claim_pending_conversation();
    if pending.attempt_count <> attempt_number
      or app_private.fail_pending_conversation(fixture_conversation, pending.lease_token, 4)
      or not app_private.fail_pending_conversation(fixture_conversation, pending.lease_token, 5) then
      raise exception 'Attempt counter or retry fencing failed';
    end if;
    select * into strict pending from app_private.conversation_pending
    where conversation_id = fixture_conversation;
    if pending.next_run_at < statement_timestamp() + make_interval(secs => power(2, attempt_number))
      or (pending.dead_lettered_at is not null) <> (attempt_number = 5) then
      raise exception 'Retry backoff or dead-letter state failed';
    end if;
  end loop;
  if exists (select from app_private.claim_pending_conversation()
             where conversation_id = fixture_conversation) then
    raise exception 'Dead-lettered job was claimed';
  end if;

  update app_private.conversation_pending
  set dead_lettered_at = null, lease_token = gen_random_uuid(),
      lease_until = statement_timestamp() - interval '1 second'
  where conversation_id = fixture_conversation;
  perform app_private.claim_pending_conversation();
  if not exists (select from app_private.conversation_pending
                 where conversation_id = fixture_conversation and dead_lettered_at is not null
                   and lease_token is null) then
    raise exception 'Exhausted crashed lease was not dead-lettered';
  end if;

  update app_private.conversation_pending set dead_lettered_at = null, attempt_count = 0,
    next_run_at = statement_timestamp()
  where conversation_id = fixture_conversation;
  select * into strict pending from app_private.claim_pending_conversation();
  if app_private.stage_ai_reply(fixture_conversation, pending.lease_token, 4, 'test') is not null
    or app_private.stage_ai_reply(fixture_conversation, gen_random_uuid(), 5, 'test') is not null then
    raise exception 'Stale worker queued an outbound reply';
  end if;

  -- Force the outbound insert to fail. The job update must roll back too.
  insert into app_private.ai_reply_outbox
    (account_id, conversation_id, message_revision, ownership_version, reply_text)
  values (fixture_account, fixture_conversation, 5, 7, 'fixture collision');
  begin
    perform app_private.stage_ai_reply(fixture_conversation, pending.lease_token, 5, 'test');
    raise exception 'Expected a duplicate outbox key violation';
  exception when unique_violation then
    null;
  end;
  delete from app_private.ai_reply_outbox where conversation_id = fixture_conversation;

  if app_private.stage_ai_reply(fixture_conversation, pending.lease_token, 5, 'test') is null then
    raise exception 'Valid lease did not stage a reply';
  end if;
  if app_private.stage_ai_reply(fixture_conversation, pending.lease_token, 5, 'test') is not null
    or (select count(*) from app_private.ai_reply_outbox where conversation_id = fixture_conversation
        and account_id = fixture_account and message_revision = 5 and status = 'PENDING') <> 1 then
    raise exception 'Expected exactly one staged reply after atomic job completion';
  end if;

  select * into strict outbound from app_private.ai_reply_outbox
  where conversation_id = fixture_conversation and message_revision = 5;
  update public.conversations set handling_mode = 'HUMAN' where id = fixture_conversation;
  if exists (select from app_private.claim_ai_reply(outbound.id)) then
    raise exception 'Human-owned conversation dispatched a stale reply';
  end if;
  if (select status from app_private.ai_reply_outbox where id = outbound.id) <> 'SKIPPED' then
    raise exception 'Stale reply was not marked skipped';
  end if;

  update public.conversations set handling_mode = 'AI' where id = fixture_conversation;
  update app_private.conversation_pending set message_revision = 6
  where conversation_id = fixture_conversation;
  insert into app_private.ai_reply_outbox
    (account_id, conversation_id, message_revision, ownership_version, reply_text)
  select account_id, id, 6, ownership_version, 'dispatch fixture'
  from public.conversations where id = fixture_conversation
  returning id into next_outbound_id;
  select * into strict outbound from app_private.claim_ai_reply(next_outbound_id);
  if outbound.status <> 'PROCESSING'
    or exists (select from app_private.claim_ai_reply(next_outbound_id))
    or app_private.finish_ai_reply(outbound.id, gen_random_uuid(), 'SENT', 'wrong-token')
    or app_private.finish_ai_reply(outbound.id, outbound.dispatch_token, 'SENT', null) then
    raise exception 'Dispatch failed to enforce current token or provider receipt';
  end if;
  update app_private.ai_reply_outbox set dispatch_until = statement_timestamp() where id = outbound.id;
  perform app_private.expire_ai_reply_dispatches();
  if (select status from app_private.ai_reply_outbox where id = outbound.id) <> 'UNKNOWN'
    or exists (select from app_private.claim_ai_reply(outbound.id)) then
    raise exception 'Uncertain dispatch was not parked or was reclaimed';
  end if;

  update app_private.conversation_pending set message_revision = 7
  where conversation_id = fixture_conversation;
  insert into app_private.ai_reply_outbox
    (account_id, conversation_id, message_revision, ownership_version, reply_text)
  select account_id, id, 7, ownership_version, 'receipt fixture'
  from public.conversations where id = fixture_conversation
  returning id into next_outbound_id;
  insert into public.whatsapp_config(user_id, account_id, phone_number_id, access_token)
  values (fixture_user, fixture_account, '12345', 'fixture');
  update app_private.inbound_processing_events set meta_phone_number_id = '12345'
  where message_id = fixture_message;
  set local role service_role;
  select * into strict dispatch_work from public.claim_ai_dispatch_work();
  if dispatch_work.id <> next_outbound_id
    or dispatch_work.provider is distinct from 'META'
    or dispatch_work.meta_phone_number_id is distinct from '12345' then
    raise exception 'Dispatch worker did not select the expected reply';
  end if;
  perform public.record_meta_webhook_delivery(
    '{"entry":[{"changes":[{"field":"messages","value":{"metadata":{"phone_number_id":"12345"},"statuses":[{"id":"provider-fixture-id","status":"read"}]}}]}]}'
  );
  if not public.finish_ai_dispatch_work(
    dispatch_work.id, dispatch_work.dispatch_token, 'SENT', 'provider-fixture-id', null, dispatch_work.meta_phone_number_id
  ) then
    raise exception 'Current dispatch could not save provider receipt';
  end if;
  reset role;
  if not exists (select from app_private.ai_reply_outbox where id = next_outbound_id
                 and status = 'SENT' and provider_message_id = 'provider-fixture-id'
                 and dispatch_token is null) then
    raise exception 'Provider receipt was not persisted';
  end if;
  set local role service_role;
  perform public.claim_ai_dispatch_work();
  reset role;
  if (select status from app_private.ai_reply_outbox where id = next_outbound_id) <> 'DELIVERED' then
    raise exception 'Early Meta receipt was not reconciled';
  end if;
end;
$$;

rollback;
