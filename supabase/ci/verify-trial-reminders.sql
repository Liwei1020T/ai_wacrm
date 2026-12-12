-- Rolled-back fixture: day-before reminders queue once, from 10:00, in the parent's language; two children in
-- one chat get one reminder each; a student with no WhatsApp conversation becomes an action item.
begin;
do $$
declare
  u uuid := gen_random_uuid(); acc uuid; area uuid; venue uuid; class uuid; s1 uuid; day date;
  contact uuid; lonely uuid; conv uuid; ali uuid; bo uuid; tan uuid; b1 uuid; b3 uuid; reminder_id uuid;
  d jsonb := '{"en": "Hi {name}! {student} {date} {time}", "zh": "您好 {name}！{student} 明天 {time} {venue} {class}"}';
begin
  insert into auth.users(id, email, raw_app_meta_data) values (u, u || '@example.invalid', '{"invite_exempt":true}');
  select account_id into strict acc from public.profiles where user_id = u;
  insert into public.business_settings(account_id, new_conversation_mode) values (acc, 'AI');
  insert into public.areas(account_id, code, name) values (acc, 'PG', 'Penang') returning id into area;
  insert into public.venues(account_id, area_id, name) values (acc, area, 'Hall') returning id into venue;
  insert into public.class_types(account_id, name) values (acc, 'Basic') returning id into class;
  insert into public.schedules(account_id, venue_id, class_type_id, weekday, start_time, end_time, trial_available)
  values (acc, venue, class, extract(dow from (now() at time zone 'Asia/Kuala_Lumpur')::date + 1), '13:00', '15:00', true);
  perform public.generate_class_sessions(acc, 10);
  select id, local_date into s1, day from public.class_sessions where account_id = acc order by start_at limit 1;

  insert into public.contacts(user_id, account_id, phone) values (u, acc, '+60123456789') returning id into contact;
  insert into public.conversations(user_id, account_id, contact_id) values (u, acc, contact) returning id into conv;
  if (select handling_mode from public.conversations where id = conv) <> 'AI' then
    raise exception 'Fixture conversation is not AI-owned';
  end if;
  insert into app_private.waha_connections(session_name, account_id, enabled, purpose)
    values ('reminder-fixture', acc, true, 'CUSTOMER_SUPPORT');
  insert into app_private.waha_contacts(session_name, chat_id, contact_id)
    values ('reminder-fixture', '60123456789@c.us', contact);
  insert into app_private.customer_memories(contact_id, account_id, language) values (contact, acc, 'zh');
  insert into public.contacts(user_id, account_id, phone) values (u, acc, '+60129999999') returning id into lonely;
  insert into public.students(account_id, contact_id, name, age, parent_name, contact_phone)
  values (acc, contact, 'Ali', 9, 'Mei', '+60123456789') returning id into ali;
  insert into public.students(account_id, contact_id, name, age, parent_name, contact_phone)
  values (acc, contact, 'Bo', 7, 'Mei', '+60123456789') returning id into bo;
  insert into public.students(account_id, contact_id, name, age, contact_phone)
  values (acc, lonely, 'Tan', 30, '+60129999999') returning id into tan;
  b1 := public.admin_create_booking(acc, u, ali, s1, null);
  perform public.admin_create_booking(acc, u, bo, s1, null);
  b3 := public.admin_create_booking(acc, u, tan, s1, null);
  update public.trial_bookings set created_at = now() - interval '1 day'
  where account_id = acc;

  if public.queue_trial_reminders(d, ((day - 1) + time '09:30') at time zone 'Asia/Kuala_Lumpur') <> 0 then
    raise exception 'Reminder queued before 10:00';
  end if;
  if public.queue_trial_reminders(d, ((day - 2) + time '12:00') at time zone 'Asia/Kuala_Lumpur') <> 0 then
    raise exception 'Reminder queued two days early';
  end if;
  if public.queue_trial_reminders(d, ((day - 1) + time '12:00') at time zone 'Asia/Kuala_Lumpur') <> 2 then
    raise exception 'Expected two queued reminders';
  end if;
  if (select count(*) from app_private.ai_reply_outbox where conversation_id = conv and kind = 'TRIAL_REMINDER'
      and reply_text in ('您好 Mei！Ali 明天 13:00 Hall Basic', '您好 Mei！Bo 明天 13:00 Hall Basic')) <> 2 then
    raise exception 'Reminder text or count is wrong';
  end if;
  if not exists (select from public.action_items where ref_id = b3 and kind = 'TRIAL_REMINDER_MANUAL' and resolved_at is null) then
    raise exception 'Student without a conversation was not raised';
  end if;
  if public.queue_trial_reminders(d, ((day - 1) + time '18:00') at time zone 'Asia/Kuala_Lumpur') <> 0
    or (select count(*) from app_private.trial_reminders where booking_id in (b1, b3)) <> 2 then
    raise exception 'Reminders were queued twice';
  end if;
  if app_private.render_trial_reminder('Hi {name}! {student}: {date}, {time}', 'en', 'Tan', 'Tan', '2026-12-11 08:00+00', 'Hall', 'Adult')
      <> 'Hi Tan! Tan: Friday, 11 Dec, 4:00 PM' then
    raise exception 'English reminder is wrong';
  end if;
  if (select string_agg(status, ',' order by status) from public.trial_reminder_statuses(acc, array[b1, b3])) <> 'MANUAL,QUEUED'
    or exists (select from public.trial_reminder_statuses(gen_random_uuid(), array[b1, b3])) then
    raise exception 'Reminder statuses are wrong';
  end if;
  -- A saved template for the language replaces the default.
  update public.business_settings set trial_reminder_template = '{"zh": "{student} 提醒"}' where account_id = acc;
  delete from app_private.trial_reminders where booking_id = b1;
  perform public.queue_trial_reminders(d, ((day - 1) + time '12:00') at time zone 'Asia/Kuala_Lumpur');
  if not exists (select from app_private.ai_reply_outbox where conversation_id = conv and reply_text = 'Ali 提醒') then
    raise exception 'Saved reminder template was not used';
  end if;
  select r.outbox_id into strict reminder_id from app_private.trial_reminders r where r.booking_id = b1;
  if not app_private.trial_reminder_current(reminder_id, ((day - 1) + time '12:00') at time zone 'Asia/Kuala_Lumpur')
    or app_private.trial_reminder_current(reminder_id, (day + time '00:01') at time zone 'Asia/Kuala_Lumpur') then
    raise exception 'Reminder validity does not match the local calendar';
  end if;

  if not exists (select from public.trial_workbench(acc, 'reminder', 0) where booking_id = b3)
    or exists (select from public.trial_workbench(gen_random_uuid(), 'reminder', 0)) then
    raise exception 'Trial workbench manual reminders were not account-scoped';
  end if;
  update public.action_items set resolved_at = now(), resolved_by = u
  where ref_id = b3 and kind = 'TRIAL_REMINDER_MANUAL';
  if exists (select from public.trial_workbench(acc, 'reminder', 0) where booking_id = b3)
    or not exists (select from public.trial_workbench(acc, 'history', 0) where booking_id = b3) then
    raise exception 'Resolved task did not move to history';
  end if;

  perform set_config('request.jwt.claim.sub', u::text, true);
  if (public.dashboard_trial_stats(7)->>'booked')::int <> 3
    or (public.dashboard_trial_stats(7)->>'upcomingTotal')::int <> 3 then
    raise exception 'Trial dashboard counts do not match the fixture';
  end if;
  if not app_private.trial_reminder_current(reminder_id) then
    raise exception 'Fixture reminder was stale before the session change';
  end if;
  update public.class_sessions set end_at = end_at + interval '15 minutes' where id = s1;
  perform app_private.claim_ai_reply(reminder_id);
  if (select status from app_private.ai_reply_outbox where id = reminder_id) <> 'SKIPPED'
    or (select status from public.trial_reminder_statuses(acc, array[b1])) <> 'MANUAL'
    or (select count(*) from public.trial_workbench(acc, 'reminder', 0) where booking_id = b1) <> 1 then
    raise exception 'Stale reminder did not leave an actionable manual follow-up';
  end if;
  perform public.admin_change_booking(acc, u, b1, 1, 'CANCEL', null, 'fixture cancellation');
  if app_private.trial_reminder_current(reminder_id, ((day - 1) + time '12:00') at time zone 'Asia/Kuala_Lumpur') then
    raise exception 'Cancelled booking still authorizes a queued reminder';
  end if;

  update public.class_sessions set start_at = now() - interval '3 hours', end_at = now() - interval '1 hour'
    where id = s1;
  if (select count(*) from public.trial_workbench(acc, 'attendance', 0)) <> 2 then
    raise exception 'Completed sessions did not generate attendance tasks';
  end if;
  perform public.admin_change_booking(acc, u, b3, 1, 'NO_SHOW', null, 'fixture attendance check');
  if (select count(*) from public.trial_workbench(acc, 'attendance', 0)) <> 1
    or not exists (select from public.trial_workbench(acc, 'history', 0) where booking_id = b3 and kind = 'NO_SHOW') then
    raise exception 'Recorded attendance did not move the workbench item to history';
  end if;
end $$;
-- Migration 115: address, map and reference fill in; a line whose field is empty is left out.
do $$
declare
  tpl text := E'Hi {name}\n📍 {venue}\n🏠 {address}\n🧭 {maps}\n🔖 Ref: {reference}\nBye';
begin
  if app_private.render_trial_reminder(tpl, 'en', 'Mei', 'Ali', now(), 'Hall', 'Basic', '1 Jalan A', 'https://maps.example/x', 'T-1')
      <> E'Hi Mei\n📍 Hall\n🏠 1 Jalan A\n🧭 https://maps.example/x\n🔖 Ref: T-1\nBye' then
    raise exception 'Reminder did not fill address, map and reference';
  end if;
  if app_private.render_trial_reminder(tpl, 'en', 'Mei', 'Ali', now(), 'Hall', 'Basic', null, ' ', 'T-1')
      <> E'Hi Mei\n📍 Hall\n🔖 Ref: T-1\nBye' then
    raise exception 'Reminder kept a line whose address or map is empty';
  end if;
end $$;
rollback;
