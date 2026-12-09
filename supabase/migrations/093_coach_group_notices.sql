-- Coach notices go to one WhatsApp group (owner decision 2026-12-09) instead of each coach.
-- With a group set, a booking event makes one notice that names the coaches; WAHA sends it.
-- Without one, the per-coach path stays (coaches must opt in, which is off by default).
begin;

alter table public.business_settings add column if not exists coach_group_chat_id text
  check (coach_group_chat_id ~ '^[0-9]+(-[0-9]+)?@g\.us$');

alter table public.coach_notifications alter column coach_id drop not null;
create unique index if not exists coach_notifications_group_once
  on public.coach_notifications(booking_id, booking_revision, event) where coach_id is null;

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
        'Coach: ' || coalesce(names, 'not assigned'), 'Please take note. Thank you.'))
    on conflict do nothing;
    if names is null and p_event in ('TRIAL_CREATED', 'TRIAL_RESCHEDULED') then
      perform app_private.raise_action(info.account_id, 'COACH_UNASSIGNED', p_booking, info.reference);
    end if;
    return;
  end if;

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
  if made = 0 and p_event in ('TRIAL_CREATED', 'TRIAL_RESCHEDULED') then
    perform app_private.raise_action(info.account_id, 'COACH_UNASSIGNED', p_booking, info.reference);
  end if;
end;
$$;

drop function public.claim_coach_notification();
create function public.claim_coach_notification()
returns table(id uuid, account_id uuid, dispatch_token uuid, body text, params jsonb, phone text, chat_id text,
  provider text, waha_session text, meta_phone_number_id text, template_name text, template_language text)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  expired record;
  candidate public.coach_notifications%rowtype;
begin
  for expired in
    update public.coach_notifications n set status = 'UNKNOWN', dispatch_token = null
    where n.status = 'PROCESSING' and n.dispatch_until <= now() returning n.id, n.account_id, n.booking_id
  loop
    perform app_private.raise_action(expired.account_id, 'NOTIFICATION_UNKNOWN', expired.id, expired.booking_id::text);
  end loop;

  select * into candidate from public.coach_notifications n where n.status = 'PENDING'
  order by n.created_at, n.id for update skip locked limit 1;
  if not found then return; end if;
  update public.coach_notifications n
  set status = 'PROCESSING', attempts = n.attempts + 1, dispatch_token = gen_random_uuid(),
      dispatch_until = now() + interval '60 seconds'
  where n.id = candidate.id returning n.* into candidate;

  -- A group notice needs a WAHA session (the Cloud API cannot post to groups); a null provider fails it.
  return query
  select candidate.id, candidate.account_id, candidate.dispatch_token, candidate.body, candidate.params, c.phone,
    case when candidate.coach_id is null then s.coach_group_chat_id
      when c.phone is not null then regexp_replace(c.phone, '\D', '', 'g') || '@c.us' end,
    case when candidate.coach_id is null then (case when s.coach_group_chat_id is not null and w.session_name is not null then 'WAHA' end)
      when not (c.active and c.notify_opt_in) then null
      when w.session_name is not null then 'WAHA'
      when s.coach_template_name is not null and m.phone_number_id is not null then 'META' end,
    w.session_name, m.phone_number_id, s.coach_template_name, s.coach_template_language
  from (select candidate.account_id as account_id) a
  left join public.coaches c on c.id = candidate.coach_id
  left join public.business_settings s on s.account_id = a.account_id
  left join public.whatsapp_config m on m.account_id = a.account_id
  left join lateral (
    select x.session_name from app_private.waha_connections x
    where x.account_id = a.account_id and x.enabled and x.purpose in ('COACH_NOTIFICATION', 'BOTH')
    order by x.session_name limit 1
  ) w on true
  limit 1;
end;
$$;
revoke all on function public.claim_coach_notification() from public, anon, authenticated;
grant execute on function public.claim_coach_notification() to service_role;

commit;
