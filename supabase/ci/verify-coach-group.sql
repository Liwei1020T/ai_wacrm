-- Rolled-back fixture: with a coach group set, a booking event makes one group notice naming the coaches.
begin;
do $$
declare
  u uuid := gen_random_uuid(); acc uuid; area uuid; venue uuid; class uuid; sched uuid; s1 uuid;
  c1 uuid; c2 uuid; contact uuid; ali uuid; b1 uuid; n record;
begin
  insert into auth.users(id, email, raw_app_meta_data) values (u, u || '@example.invalid', '{"invite_exempt":true}');
  select account_id into strict acc from public.profiles where user_id = u;
  insert into public.business_settings(account_id, new_conversation_mode, coach_group_chat_id) values (acc, 'HUMAN', '120363000000000001@g.us');
  insert into public.areas(account_id, code, name) values (acc, 'PG', 'Penang') returning id into area;
  insert into public.venues(account_id, area_id, name) values (acc, area, 'Hall') returning id into venue;
  insert into public.class_types(account_id, name) values (acc, 'Basic') returning id into class;
  insert into public.schedules(account_id, venue_id, class_type_id, weekday, start_time, end_time, trial_available)
  values (acc, venue, class, extract(dow from (now() at time zone 'Asia/Kuala_Lumpur')::date + 2), '13:00', '15:00', true)
  returning id into sched;
  perform public.generate_class_sessions(acc, 10);
  select id into s1 from public.class_sessions where account_id = acc order by start_at limit 1;
  -- Neither coach opted in to private messages; the group still hears about the booking.
  insert into public.coaches(account_id, name, phone, notify_opt_in) values (acc, 'Coach A', '+60111111111', false) returning id into c1;
  insert into public.coaches(account_id, name, phone, notify_opt_in) values (acc, 'Coach B', '+60122222222', false) returning id into c2;
  insert into public.coach_assignments(account_id, coach_id, schedule_id) values (acc, c1, sched), (acc, c2, sched);
  insert into public.contacts(user_id, account_id, phone) values (u, acc, '+60123456789') returning id into contact;
  insert into public.students(account_id, contact_id, name, age, parent_name, contact_phone)
  values (acc, contact, 'Ali', 9, 'P', '+60123456789') returning id into ali;

  b1 := public.admin_create_booking(acc, u, ali, s1, null);
  if (select count(*) from public.coach_notifications where booking_id = b1) <> 1
    or not exists (select from public.coach_notifications where booking_id = b1 and coach_id is null
      and body like '%Coach: Coach A, Coach B%') then
    raise exception 'Group notice is wrong';
  end if;

  -- No WAHA session for coach notices yet: the claim names the group but has no provider.
  select * into strict n from public.claim_coach_notification();
  if n.chat_id <> '120363000000000001@g.us' or n.provider is not null then
    raise exception 'Group claim without a session is wrong';
  end if;
  perform public.finish_coach_notification(n.id, n.dispatch_token, 'FAILED', null);

  insert into app_private.waha_connections(session_name, account_id, enabled, purpose) values ('coach-group-fixture', acc, true, 'COACH_NOTIFICATION');
  -- The failed send waits before its next attempt.
  if exists (select from public.claim_coach_notification()) then
    raise exception 'Failed notice was retried without waiting';
  end if;
  update public.coach_notifications set next_attempt_at = now() where id = n.id;
  select * into strict n from public.claim_coach_notification();
  if n.provider <> 'WAHA' or n.waha_session <> 'coach-group-fixture' or n.chat_id <> '120363000000000001@g.us' then
    raise exception 'Group claim is wrong';
  end if;
  -- No assignment is required to notify the group. Replaying the same event is harmless.
  perform public.finish_coach_notification(n.id, n.dispatch_token, 'SENT', 'group-fixture');
  perform app_private.notify_coaches(b1, 'TRIAL_RESCHEDULED', '{}'::uuid[]);
  perform app_private.notify_coaches(b1, 'TRIAL_RESCHEDULED', '{}'::uuid[]);
  if (select count(*) from public.coach_notifications where booking_id=b1
        and event='TRIAL_RESCHEDULED' and coach_id is null and body not like '%Coach:%') <> 1
    or exists (select from public.action_items where account_id=acc and kind='COACH_UNASSIGNED') then
    raise exception 'Group delivery incorrectly requires an individual assignment';
  end if;
  update public.business_settings set coach_group_chat_id = null where account_id = acc;
  perform app_private.notify_coaches(b1, 'TRIAL_CANCELLED', array[c1,c2]);
  if not exists (select from public.trial_workbench(acc, 'delivery', 0)
    where booking_id = b1 and kind = 'COACH_NOTICE_SETUP')
    or exists (select from public.action_items where account_id = acc and kind = 'COACH_UNASSIGNED')
    then raise exception 'Assigned coaches without consent must be a notification task'; end if;
end $$;
rollback;
