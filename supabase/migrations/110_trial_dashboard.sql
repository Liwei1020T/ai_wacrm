begin;

create function public.dashboard_trial_stats(p_days integer)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  account uuid;
  now_at timestamptz := statement_timestamp();
  since timestamptz;
  previous timestamptz;
begin
  select p.account_id into account from public.profiles p where p.user_id = auth.uid();
  if account is null then raise exception 'Account membership required' using errcode = '42501'; end if;
  if p_days is null or p_days not in (1, 7, 30, 90) then
    raise exception 'Invalid date range' using errcode = '22023';
  end if;

  since := (date_trunc('day', now_at at time zone 'Asia/Kuala_Lumpur') - make_interval(days => p_days - 1))
    at time zone 'Asia/Kuala_Lumpur';
  previous := since - make_interval(days => p_days);

  return (
    with created as (
      select count(*) filter (where b.created_at >= since) as booked,
        count(*) filter (where b.created_at < since) as previous
      from public.trial_bookings b
      where b.account_id = account and b.created_at >= previous and b.created_at <= now_at
    ), finished as (
      select count(*) as total, count(*) filter (where b.status = 'NO_SHOW') as no_show
      from public.trial_bookings b
      join public.class_sessions cs on cs.id = b.session_id and cs.account_id = b.account_id
      where b.account_id = account and b.status in ('COMPLETED', 'NO_SHOW')
        and cs.start_at >= since and cs.start_at <= now_at
    ), upcoming as (
      select b.id, cs.start_at, s.name, s.age, ct.name as class_name, v.name as venue,
        count(*) over () as total
      from public.trial_bookings b
      join public.class_sessions cs on cs.id = b.session_id and cs.account_id = b.account_id
      join public.students s on s.id = b.student_id and s.account_id = b.account_id
      join public.class_types ct on ct.id = cs.class_type_id and ct.account_id = cs.account_id
      join public.venues v on v.id = cs.venue_id and v.account_id = cs.account_id
      where b.account_id = account and b.status = 'CONFIRMED' and cs.status = 'SCHEDULED'
        and cs.start_at > now_at and cs.start_at <= now_at + interval '7 days'
      order by cs.start_at, b.id limit 8
    ), actions as (
      select count(*) as total, count(*) filter (where a.kind = 'COACH_UNASSIGNED'
        and exists (select from public.trial_bookings b where b.id = a.ref_id
          and b.account_id = account and b.status = 'CONFIRMED')) as need_coach
      from public.action_items a where a.account_id = account and a.resolved_at is null
    )
    select jsonb_build_object(
      'booked', created.booked, 'bookedPrevious', created.previous,
      'noShow', finished.no_show, 'finished', finished.total,
      'needCoach', actions.need_coach, 'openActions', actions.total,
      'upcomingTotal', coalesce((select max(u.total) from upcoming u), 0),
      'upcoming', coalesce((select jsonb_agg(jsonb_build_object(
        'id', u.id, 'startAt', u.start_at, 'student', u.name, 'age', u.age,
        'className', u.class_name, 'venue', u.venue) order by u.start_at, u.id) from upcoming u), '[]'::jsonb)
    ) from created cross join finished cross join actions
  );
end;
$$;
revoke all on function public.dashboard_trial_stats(integer) from public, anon;
grant execute on function public.dashboard_trial_stats(integer) to authenticated;
notify pgrst, 'reload schema';
commit;
