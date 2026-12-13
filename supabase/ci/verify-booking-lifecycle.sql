-- Rolled-back fixture: QA-25 (after-start handoff), QA-28 (cancel and coach-swap notices),
-- QA-30 (results after class).
begin;
do $$
declare
  u uuid := gen_random_uuid(); acc uuid; area uuid; venue uuid; class uuid; sched uuid;
  s1 uuid; s2 uuid; s3 uuid; c1 uuid; c2 uuid; contact uuid; conv uuid;
  ali uuid; mei uuid; ben uuid; b1 uuid; b2 uuid; b3 uuid; msg uuid; outcome text; job record; n record;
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
  select id into s3 from public.class_sessions where account_id = acc order by start_at offset 2 limit 1;
  insert into public.coaches(account_id, name, phone, notify_opt_in) values (acc, 'C1', '+60111111111', true) returning id into c1;
  insert into public.coaches(account_id, name, phone, notify_opt_in) values (acc, 'C2', '+60122222222', true) returning id into c2;
  insert into public.coach_assignments(account_id, coach_id, schedule_id) values (acc, c1, sched);
  insert into public.contacts(user_id, account_id, phone) values (u, acc, '+60123456789') returning id into contact;
  insert into public.students(account_id, contact_id, name, age, parent_name, contact_phone)
  values (acc, contact, 'Ali', 9, 'P', '+60123456789') returning id into ali;
  insert into public.students(account_id, contact_id, name, age, parent_name, contact_phone)
  values (acc, contact, 'Mei', 7, 'P', '+60123456789') returning id into mei;
  insert into public.students(account_id, contact_id, name, age, parent_name, contact_phone)
  values (acc, contact, 'Ben', 8, 'P', '+60123456789') returning id into ben;

  -- QA-28: a cancellation supersedes the pending creation notice and tells the coach.
  b1 := public.admin_create_booking(acc, u, ali, s1, null);
  perform public.admin_change_booking(acc, u, b1, 1, 'CANCEL', null, 'family request');
  if not exists (select from public.coach_notifications where booking_id = b1 and event = 'TRIAL_CREATED' and status = 'SKIPPED')
    or (select count(*) from public.coach_notifications where booking_id = b1 and event = 'TRIAL_CANCELLED'
        and coach_id = c1 and status = 'PENDING') <> 1 then
    raise exception 'Cancel notifications are wrong';
  end if;

  -- A notice about an older booking revision cannot be resent.
  update public.coach_notifications set status = 'FAILED' where booking_id = b1 and event = 'TRIAL_CREATED';
  begin
    perform public.admin_retry_coach_notification(acc, u, (select id from public.coach_notifications where booking_id = b1 and event = 'TRIAL_CREATED'));
    raise exception 'Stale coach notice was retried';
  exception when sqlstate 'PT409' then null;
  end;
  begin
    perform public.admin_change_booking(acc, u, b1, 2, 'CANCEL', null, '  ');
    raise exception 'Admin change without a reason was accepted';
  exception when sqlstate '22023' then null;
  end;

  -- QA-28: adding and removing a coach notifies that coach about live bookings only.
  b2 := public.admin_create_booking(acc, u, mei, s1, null);
  insert into public.coach_assignments(account_id, coach_id, session_id, notify) values (acc, c1, s1, false);
  if exists (select from public.coach_notifications where event = 'TRIAL_ASSIGNMENT_CHANGED') then
    raise exception 'A no-notify assignment sent a notice';
  end if;
  delete from public.coach_assignments where session_id = s1;
  insert into public.coach_assignments(account_id, coach_id, session_id) values (acc, c2, s1);
  delete from public.coach_assignments where coach_id = c1 and schedule_id = sched;
  if (select count(*) from public.coach_notifications where booking_id = b2 and event = 'TRIAL_ASSIGNMENT_CHANGED') <> 2
    or not exists (select from public.coach_notifications where booking_id = b2 and event = 'TRIAL_ASSIGNMENT_CHANGED' and coach_id = c2)
    or not exists (select from public.coach_notifications where booking_id = b2 and event = 'TRIAL_ASSIGNMENT_CHANGED' and coach_id = c1)
    or exists (select from public.coach_notifications where booking_id = b1 and event = 'TRIAL_ASSIGNMENT_CHANGED') then
    raise exception 'Coach-swap notifications are wrong';
  end if;
  if (select array_agg(c) from app_private.session_coaches(s1) c) <> array[c2] then
    raise exception 'Session coach override is wrong';
  end if;

  -- QA-25: a customer confirms a cancellation after class started: hand off, keep the booking.
  b3 := public.admin_create_booking(acc, u, ben, s2, null);
  insert into public.conversations(user_id, account_id, contact_id) values (u, acc, contact) returning id into conv;
  insert into public.messages(conversation_id, sender_type, content_type, content_text, message_id)
  values (conv, 'customer', 'text', 'Please cancel Ben', 'l1') returning id into msg;
  insert into app_private.inbound_processing_events(message_id, conversation_id, account_id, received_at)
  values (msg, conv, acc, now() - interval '1 minute');
  select * into strict job from public.claim_conversation_work();
  if not public.apply_agent_turn(conv, job.lease_token, job.message_revision, jsonb_build_object(
      'reply', 'summary', 'language', 'en', 'draft', jsonb_build_object('action', 'CANCEL', 'ready', true,
      'successText', 'cancelled', 'fields', jsonb_build_object('bookingId', b3, 'revision', 1)))) then
    raise exception 'Cancel draft was not applied';
  end if;
  select * into strict n from public.claim_ai_dispatch_work();
  perform public.finish_ai_dispatch_work(n.id, n.dispatch_token, 'SENT', 'lo1');
  insert into public.messages(conversation_id, sender_type, content_type, content_text, message_id)
  values (conv, 'customer', 'text', 'Confirm cancellation', 'l2') returning id into msg;
  insert into app_private.inbound_processing_events(message_id, conversation_id, account_id, received_at)
  values (msg, conv, acc, clock_timestamp());
  update app_private.conversation_pending set next_run_at = now() - interval '1 second' where conversation_id = conv;
  select * into strict job from public.claim_conversation_work();
  update public.class_sessions set start_at = now() - interval '10 minutes', end_at = now() + interval '1 hour' where id = s2;
  outcome := public.try_confirm_draft(conv, job.lease_token, job.message_revision);
  if outcome <> 'HANDOFF'
    or (select handoff_reason from public.conversations where id = conv) <> 'CLASS_STARTED'
    or (select handling_mode from public.conversations where id = conv) <> 'HUMAN'
    or (select status from public.trial_bookings where id = b3) <> 'CONFIRMED' then
    raise exception 'After-start change did not hand off: %', outcome;
  end if;

  -- A started trial without a result blocks a new booking until an admin records it.
  begin
    perform public.admin_create_booking(acc, u, ben, s3, 'x');
    raise exception 'Booked over a trial with no result';
  exception when sqlstate 'PT409' then
    if sqlerrm <> 'RESULT_PENDING' then raise; end if;
  end;

  -- QA-30: admins record results once class has started; the trial is then used.
  perform public.admin_change_booking(acc, u, b3, 1, 'COMPLETE', null, 'attended');
  if (select status from public.trial_bookings where id = b3) <> 'COMPLETED'
    or not exists (select from public.booking_history where booking_id = b3 and action = 'COMPLETE' and actor_id = u) then
    raise exception 'Result was not recorded';
  end if;
  begin
    perform public.admin_create_booking(acc, u, ben, s3, null);
    raise exception 'A used trial was booked again';
  exception when sqlstate 'PT409' then null;
  end;

  update public.class_sessions set start_at = now() - interval '3 hours', end_at = now() - interval '1 hour' where id = s1;
  perform public.admin_change_booking(acc, u, b2, 1, 'NO_SHOW', null, 'absent');
  begin
    perform public.admin_create_booking(acc, u, mei, s3, null);
    raise exception 'A no-show was rebooked without a reason';
  exception when sqlstate 'PT409' then null;
  end;
  perform public.admin_create_booking(acc, u, mei, s3, 'parent called, family emergency');
end $$;
rollback;
