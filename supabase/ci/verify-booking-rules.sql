-- Rolled-back fixture: QA-23, QA-24, QA-27 booking rules.
begin;
do $$
declare
  u uuid := gen_random_uuid(); acc uuid; area uuid; venue uuid; class uuid; contact uuid;
  ali uuid; mei uuid; open_session uuid; closed uuid; booking uuid; attempt text;
begin
  insert into auth.users(id, email, raw_app_meta_data) values (u, u || '@example.invalid', '{"invite_exempt":true}');
  select account_id into strict acc from public.profiles where user_id = u;
  insert into public.areas(account_id, code, name) values (acc, 'PG', 'Penang') returning id into area;
  insert into public.venues(account_id, area_id, name) values (acc, area, 'Hall') returning id into venue;
  insert into public.class_types(account_id, name) values (acc, 'Basic') returning id into class;
  insert into public.schedules(account_id, venue_id, class_type_id, weekday, start_time, end_time, trial_available)
  values (acc, venue, class, extract(dow from (now() at time zone 'Asia/Kuala_Lumpur')::date + 2), '13:00', '15:00', true);
  perform public.generate_class_sessions(acc, 30);
  select id into open_session from public.class_sessions where account_id = acc order by start_at limit 1;
  select id into closed from public.class_sessions where account_id = acc order by start_at offset 1 limit 1;
  insert into public.contacts(user_id, account_id, phone) values (u, acc, '+60123456789') returning id into contact;
  insert into public.students(account_id, contact_id, name, age, parent_name, contact_phone) values (acc, contact, 'Ali', 9, 'Parent', '+60123456789') returning id into ali;
  insert into public.students(account_id, contact_id, name, age, parent_name, contact_phone) values (acc, contact, 'Mei', 7, 'Parent', '+60123456789') returning id into mei;

  foreach attempt in array array['CANCELLED', 'NO_TRIAL', 'STARTED'] loop
    update public.class_sessions set status = case when attempt = 'CANCELLED' then 'CANCELLED' else 'SCHEDULED' end,
      trial_available = attempt <> 'NO_TRIAL',
      start_at = case when attempt = 'STARTED' then now() - interval '1 second' else now() + interval '2 days' end,
      end_at = now() + interval '3 days'
    where id = closed;
    begin
      perform public.admin_create_booking(acc, u, ali, closed, null);
      raise exception '% session was bookable', attempt;
    exception when sqlstate 'PT409' then null;
    end;
  end loop;

  booking := public.admin_create_booking(acc, u, ali, open_session, null);
  perform public.admin_create_booking(acc, u, mei, open_session, null);
  if (select count(*) from public.trial_bookings where account_id = acc and status = 'CONFIRMED') <> 2 then
    raise exception 'Siblings are not independent';
  end if;
  if (select count(*) from public.action_items where account_id = acc and kind = 'COACH_NOTICE_SETUP') <> 2 then
    raise exception 'Missing notification destination raised no setup action';
  end if;
  perform public.admin_change_booking(acc, u, booking, 1, 'CANCEL', null, 'family request');
  perform public.admin_create_booking(acc, u, ali, open_session, null);
end $$;
rollback;
