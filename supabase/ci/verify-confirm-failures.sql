-- Rolled-back fixture: how try_confirm_draft treats a confirmation that cannot be saved.
-- A closed session gets a server-rendered "pick another time" reply; other refusals and
-- unexpected errors hand off to staff; nothing is booked in either case.
begin;

-- Sends the summary for `turn`, then a "Confirm" from the parent; returns the new lease.
create function pg_temp.summary_then_yes(conv uuid, acc uuid, turn jsonb, tag text)
returns record language plpgsql as $$
declare job record; n record; msg uuid;
begin
  insert into public.messages(conversation_id, sender_type, content_type, content_text, message_id)
  values (conv, 'customer', 'text', 'book it', tag || '-ask') returning id into msg;
  insert into app_private.inbound_processing_events(message_id, conversation_id, account_id, received_at)
  values (msg, conv, acc, now() - interval '1 minute');
  update app_private.conversation_pending set next_run_at = now() - interval '1 second' where conversation_id = conv;
  select * into strict job from public.claim_conversation_work();
  if not public.apply_agent_turn(conv, job.lease_token, job.message_revision, turn) then
    raise exception 'Summary turn was not applied (%)', tag;
  end if;
  -- Earlier cases leave replies queued; send everything so this summary counts as sent.
  loop
    select * into n from public.claim_ai_dispatch_work();
    exit when n.id is null;
    perform public.finish_ai_dispatch_work(n.id, n.dispatch_token, 'SENT', tag || '-out-' || n.id);
  end loop;
  insert into public.messages(conversation_id, sender_type, content_type, content_text, message_id)
  values (conv, 'customer', 'text', case when turn #>> '{draft,action}' = 'CANCEL' then '确认取消' else 'Confirm' end, tag || '-yes') returning id into msg;
  insert into app_private.inbound_processing_events(message_id, conversation_id, account_id, received_at)
  values (msg, conv, acc, clock_timestamp());
  update app_private.conversation_pending set next_run_at = now() - interval '1 second' where conversation_id = conv;
  select * into strict job from public.claim_conversation_work();
  return job;
end;
$$;

-- Force the same retryable SQLSTATE that a busy session lock produces.
create function pg_temp.busy_student() returns trigger language plpgsql as $$
begin
  raise exception 'synthetic contention' using errcode = '55P03';
end $$;

do $$
declare
  u uuid := gen_random_uuid(); acc uuid; area uuid; venue uuid; class uuid; sched uuid;
  s1 uuid; s2 uuid; contact uuid; conv uuid; ali uuid; b1 uuid; job record; outcome text;
  create_turn jsonb;
begin
  insert into auth.users(id, email, raw_app_meta_data) values (u, u || '@example.invalid', '{"invite_exempt":true}');
  select account_id into strict acc from public.profiles where user_id = u;
  insert into public.business_settings(account_id, new_conversation_mode) values (acc, 'AI');
  insert into public.areas(account_id, code, name) values (acc, 'PG', 'Penang') returning id into area;
  insert into public.venues(account_id, area_id, name) values (acc, area, 'Hall') returning id into venue;
  insert into public.class_types(account_id, name) values (acc, 'Basic') returning id into class;
  insert into public.schedules(account_id, venue_id, class_type_id, weekday, start_time, end_time, trial_available)
  values (acc, venue, class, extract(dow from (now() at time zone 'Asia/Kuala_Lumpur')::date + 2), '13:00', '15:00', true)
  returning id into sched;
  perform public.generate_class_sessions(acc, 30);
  select id into s1 from public.class_sessions where account_id = acc order by start_at limit 1;
  select id into s2 from public.class_sessions where account_id = acc order by start_at offset 1 limit 1;

  -- 1. Staff close the session to trials (e.g. full) between the summary and the "yes": reply in the parent's language, stay with AI.
  insert into public.contacts(user_id, account_id, phone) values (u, acc, '+60120000001') returning id into contact;
  insert into public.conversations(user_id, account_id, contact_id) values (u, acc, contact) returning id into conv;
  create_turn := jsonb_build_object('reply', 'summary', 'language', 'zh', 'draft', jsonb_build_object(
    'action', 'CREATE', 'ready', true, 'successText', 'booked', 'fields', jsonb_build_object(
      'studentName', 'Mei', 'studentAge', 8, 'parentName', 'P', 'contactPhone', '+60120000001', 'sessionId', s1)));
  -- Roll back just this scenario so the normal confirmation cases can reuse the conversation.
  begin
    job := pg_temp.summary_then_yes(conv, acc, create_turn, 'busy');
    create trigger simulate_contention before insert on public.students
      for each row execute function pg_temp.busy_student();
    update app_private.conversation_pending set lease_until=null, lease_token=null, attempt_count=0
      where conversation_id=conv;
    for i in 1..5 loop
      update app_private.conversation_pending set next_run_at=statement_timestamp()-interval '1 second' where conversation_id=conv;
      if exists(select from public.claim_agent_work()) then raise exception 'Confirmation fell through to model'; end if;
      if not exists(select from app_private.conversation_pending where conversation_id=conv and attempt_count=i
        and lease_token is null and next_run_at>statement_timestamp() and (dead_lettered_at is not null)=(i=5))
        then raise exception 'Attempt % not persisted', i; end if;
    end loop;
    perform public.claim_agent_work();
    if (select handling_mode from public.conversations where id=conv)<>'HUMAN'
      or exists(select from public.trial_bookings where account_id=acc)
      or exists(select from public.students where contact_id=contact)
      or (select count(*) from app_private.ai_reply_outbox where conversation_id=conv and kind='HANDOFF_NOTICE')<>1
      then raise exception 'Expected one handoff and no booking after retry exhaustion'; end if;
    raise exception using errcode='Z0001';
  exception when sqlstate 'Z0001' then null;
  end;

  job := pg_temp.summary_then_yes(conv, acc, create_turn, 'c1');
  update public.class_sessions set trial_available = false where id = s1;
  outcome := public.try_confirm_draft(conv, job.lease_token, job.message_revision);
  if outcome <> 'REJECTED:SESSION_UNAVAILABLE'
    or (select handling_mode from public.conversations where id = conv) <> 'AI'
    or exists (select from public.trial_bookings where account_id = acc)
    or exists (select from public.students where contact_id = contact)
    or (select status from app_private.booking_drafts where conversation_id = conv) <> 'EXPIRED'
    or not exists (select from app_private.ai_reply_outbox where conversation_id = conv
        and message_revision = job.message_revision and reply_text like '抱歉，这个时段已不再开放试课%') then
    raise exception 'Closed session was not answered with a new-time request: %', outcome;
  end if;
  -- The revision is finished: the model is not asked about the same "yes" again.
  if public.try_confirm_draft(conv, job.lease_token, job.message_revision) <> 'NONE' then
    raise exception 'Refused confirmation was processed twice';
  end if;

  -- 2. Staff changed the booking after the summary (stale revision): hand off, keep the booking.
  insert into public.contacts(user_id, account_id, phone) values (u, acc, '+60120000002') returning id into contact;
  insert into public.students(account_id, contact_id, name, age, parent_name, contact_phone)
  values (acc, contact, 'Ali', 9, 'P', '+60120000002') returning id into ali;
  b1 := public.admin_create_booking(acc, u, ali, s2, null);
  insert into public.conversations(user_id, account_id, contact_id) values (u, acc, contact) returning id into conv;
  job := pg_temp.summary_then_yes(conv, acc, jsonb_build_object('reply', 'summary', 'language', 'en',
    'draft', jsonb_build_object('action', 'CANCEL', 'ready', true, 'successText', 'cancelled',
      'fields', jsonb_build_object('bookingId', b1, 'revision', 1))), 'c2');
  update public.trial_bookings set revision = revision + 1 where id = b1;
  outcome := public.try_confirm_draft(conv, job.lease_token, job.message_revision);
  if outcome <> 'HANDOFF'
    or (select handoff_reason from public.conversations where id = conv) <> 'BOOKING_CHANGED'
    or (select status from public.trial_bookings where id = b1) <> 'CONFIRMED' then
    raise exception 'Stale booking change did not hand off: %', outcome;
  end if;

  -- 3. An unexpected error (unreadable draft field) hands off and raises an action item, not a retry loop.
  insert into public.contacts(user_id, account_id, phone) values (u, acc, '+60120000003') returning id into contact;
  insert into public.conversations(user_id, account_id, contact_id) values (u, acc, contact) returning id into conv;
  create_turn := jsonb_set(jsonb_set(create_turn, '{language}', '"en"'), '{draft,fields,sessionId}', to_jsonb(s2));
  job := pg_temp.summary_then_yes(conv, acc, create_turn, 'c3');
  update app_private.booking_drafts set fields = fields || '{"studentAge": "eight"}'
  where conversation_id = conv and status = 'AWAITING_CONFIRMATION';
  outcome := public.try_confirm_draft(conv, job.lease_token, job.message_revision);
  if outcome <> 'HANDOFF'
    or (select handoff_reason from public.conversations where id = conv) <> 'BOOKING_FAILED'
    or not exists (select from public.action_items where account_id = acc and kind = 'BOOKING_FAILED'
        and ref_id = conv and detail like '%22P02%')
    or exists (select from public.students where contact_id = contact) then
    raise exception 'Unexpected confirmation error did not hand off: %', outcome;
  end if;
end;
$$;
rollback;
