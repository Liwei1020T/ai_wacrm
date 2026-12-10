-- Rolled-back fixture: day-before reminders queue once, from 10:00, in the parent's language; two children in
-- one chat get one reminder each; a student with no WhatsApp conversation becomes an action item.
begin;
do $$
declare
  u uuid := gen_random_uuid(); acc uuid; area uuid; venue uuid; class uuid; s1 uuid; day date;
  contact uuid; lonely uuid; conv uuid; ali uuid; bo uuid; tan uuid; b1 uuid; b3 uuid;
  d jsonb := '{"en": "Hi {name}! {student} {date} {time}", "zh": "您好 {name}！{student} 明天 {time} {venue} {class}"}';
begin
  insert into auth.users(id, email, raw_app_meta_data) values (u, u || '@example.invalid', '{"invite_exempt":true}');
  select account_id into strict acc from public.profiles where user_id = u;
  insert into public.business_settings(account_id, new_conversation_mode) values (acc, 'AI');
  insert into public.areas(account_id, code, name) values (acc, 'PG', 'Penang') returning id into area;
  insert into public.venues(account_id, area_id, name) values (acc, area, 'Hall') returning id into venue;
  insert into public.class_types(account_id, name) values (acc, 'Basic') returning id into class;
  insert into public.schedules(account_id, venue_id, class_type_id, weekday, start_time, end_time, trial_available)
  values (acc, venue, class, extract(dow from (now() at time zone 'Asia/Kuala_Lumpur')::date + 2), '13:00', '15:00', true);
  perform public.generate_class_sessions(acc, 10);
  select id, local_date into s1, day from public.class_sessions where account_id = acc order by start_at limit 1;

  insert into public.contacts(user_id, account_id, phone) values (u, acc, '+60123456789') returning id into contact;
  insert into public.conversations(user_id, account_id, contact_id) values (u, acc, contact) returning id into conv;
  if (select handling_mode from public.conversations where id = conv) <> 'AI' then
    raise exception 'Fixture conversation is not AI-owned';
  end if;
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
end $$;
rollback;
