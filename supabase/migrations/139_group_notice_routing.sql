begin;

create or replace function app_private.notify_coaches(p_booking uuid, p_event text, p_coaches uuid[])
returns void language plpgsql set search_path = '' as $$
declare
  info record;
  made int;
  group_chat text;
  names text;
  title text;
begin
  select b.account_id, b.revision, b.reference, st.name as student, st.age, ct.name as class, v.name as venue,
    to_char(s.start_at at time zone 'Asia/Kuala_Lumpur', 'FMDay, DD Mon YYYY') as day,
    to_char(s.start_at at time zone 'Asia/Kuala_Lumpur', 'FMHH12:MI AM') || ' – '
      || to_char(s.end_at at time zone 'Asia/Kuala_Lumpur', 'FMHH12:MI AM') as hours
  into strict info
  from public.trial_bookings b
  join public.students st on st.id = b.student_id
  join public.class_sessions s on s.id = b.session_id
  join public.class_types ct on ct.id = s.class_type_id
  join public.venues v on v.id = s.venue_id
  where b.id = p_booking;

  select s.coach_group_chat_id into group_chat from public.business_settings s where s.account_id = info.account_id;
  select string_agg(c.name, ', ' order by c.name) into names
  from public.coaches c where c.id = any(p_coaches) and c.account_id = info.account_id and c.active;
  title := case p_event when 'TRIAL_CREATED' then 'NEW TRIAL BOOKING' when 'TRIAL_RESCHEDULED' then 'TRIAL RESCHEDULED'
    when 'TRIAL_CANCELLED' then 'TRIAL CANCELLED' else 'TRIAL COACH ASSIGNMENT CHANGED' end;

  if group_chat is not null then
    insert into public.coach_notifications(account_id, booking_id, booking_revision, coach_id, event, params, body)
    values (info.account_id, p_booking, info.revision, null, p_event,
      jsonb_build_array(info.reference, info.student || ' (Age ' || info.age || ')', info.class, info.venue, info.day, info.hours),
      concat_ws(E'\n', title, 'Booking: ' || info.reference,
        'Student: ' || info.student || ' (Age ' || info.age || ')',
        'Class: ' || info.class, 'Venue: ' || info.venue, 'Date: ' || info.day, 'Time: ' || info.hours,
        'Coach: ' || names, 'Please take note. Thank you.'))
    on conflict do nothing;
    -- An accepted group route is independent of the optional roster.
    return;
  end if;

  -- Preserve explicitly opted-in individual delivery for non-group installations.
  insert into public.coach_notifications(account_id, booking_id, booking_revision, coach_id, event, params, body)
  select info.account_id, p_booking, info.revision, c.id, p_event,
    jsonb_build_array(info.reference, info.student || ' (Age ' || info.age || ')', info.class, info.venue, info.day, info.hours),
    concat_ws(E'\n', title, 'Booking: ' || info.reference,
      'Student: ' || info.student || ' (Age ' || info.age || ')',
      'Class: ' || info.class, 'Venue: ' || info.venue, 'Date: ' || info.day, 'Time: ' || info.hours,
      'Please take note. Thank you.')
  from public.coaches c
  where c.id = any(p_coaches) and c.account_id = info.account_id and c.active and c.notify_opt_in
  on conflict do nothing;
  get diagnostics made = row_count;
  if made = 0 and not exists (
    select from public.coach_notifications n where n.booking_id = p_booking
      and n.booking_revision = info.revision and n.event = p_event
  ) then
    perform app_private.raise_action(info.account_id, 'COACH_NOTICE_SETUP', p_booking, info.reference);
  end if;
end;
$$;

-- Reclassify open legacy alerts only. Never re-send historical bookings during migration.
-- Keep an existing delivery task when both alerts were recorded.
update public.action_items a set resolved_at = now()
where a.kind = 'COACH_UNASSIGNED' and a.resolved_at is null and exists (
  select from public.action_items x where x.account_id=a.account_id and x.ref_id=a.ref_id
    and x.kind='COACH_NOTICE_SETUP' and x.resolved_at is null
  union all
  select from public.coach_notifications n join public.trial_bookings b on b.id=n.booking_id
    where n.account_id=a.account_id and n.booking_id=a.ref_id and n.booking_revision=b.revision
      and n.event in ('TRIAL_CREATED','TRIAL_RESCHEDULED') and n.status <> 'SKIPPED'
);

update public.action_items a set kind='COACH_NOTICE_SETUP'
from public.trial_bookings b where a.account_id=b.account_id and a.ref_id=b.id
  and a.kind='COACH_UNASSIGNED' and a.resolved_at is null and b.status='CONFIRMED';

commit;
