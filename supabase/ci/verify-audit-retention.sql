-- Rolled-back fixture: deleting a contact, booking or coach keeps audit and history rows;
-- deleting the whole account still removes them.
begin;
do $$
declare
  u uuid := gen_random_uuid(); acc uuid; area uuid; venue uuid; class uuid; sched uuid; s1 uuid;
  coach uuid; contact uuid; conv uuid; ali uuid; b1 uuid;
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
  perform public.generate_class_sessions(acc, 14);
  select id into s1 from public.class_sessions where account_id = acc order by start_at limit 1;
  insert into public.coaches(account_id, name, phone, notify_opt_in) values (acc, 'C1', '+60111111111', true) returning id into coach;
  insert into public.coach_assignments(account_id, coach_id, schedule_id) values (acc, coach, sched);
  insert into public.contacts(user_id, account_id, phone) values (u, acc, '+60120000009') returning id into contact;
  insert into public.conversations(user_id, account_id, contact_id) values (u, acc, contact) returning id into conv;
  insert into public.students(account_id, contact_id, name, age, parent_name, contact_phone)
  values (acc, contact, 'Ali', 9, 'P', '+60120000009') returning id into ali;
  b1 := public.admin_create_booking(acc, u, ali, s1, null);
  update public.trial_bookings set conversation_id = conv where id = b1;
  perform app_private.request_handoff(conv, 'TEST');
  insert into app_private.ai_turn_log(account_id, conversation_id) values (acc, conv);

  -- A booking or coach with history cannot be deleted (staff cancel or deactivate instead).
  begin
    delete from public.trial_bookings where id = b1;
    raise exception 'A booking with history was deleted';
  exception when foreign_key_violation then null;
  end;
  begin
    delete from public.coaches where id = coach;
    raise exception 'A coach with notices was deleted';
  exception when foreign_key_violation then null;
  end;

  -- Deleting the contact (Contacts page) erases the chat but not the audit, turn count or booking.
  delete from public.contacts where id = contact;
  if exists (select from public.conversations where id = conv)
    or not exists (select from app_private.conversation_ownership_audit where account_id = acc and conversation_id is null)
    or (select count(*) from app_private.ai_turn_log where account_id = acc and conversation_id is null) <> 1
    or (select conversation_id from public.trial_bookings where id = b1) is not null
    or (select count(*) from public.booking_history where booking_id = b1) <> 1
    or not exists (select from public.coach_notifications where booking_id = b1) then
    raise exception 'Deleting a contact removed audit or booking history';
  end if;

  -- Removing the whole account still removes everything it owns.
  delete from public.accounts where id = acc;
  if exists (select from public.booking_history where account_id = acc)
    or exists (select from public.coach_notifications where account_id = acc)
    or exists (select from app_private.conversation_ownership_audit where account_id = acc)
    or exists (select from app_private.ai_turn_log where account_id = acc) then
    raise exception 'Account deletion left history behind';
  end if;
end;
$$;
rollback;
