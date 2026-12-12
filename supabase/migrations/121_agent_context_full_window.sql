-- 121_agent_context_full_window
--
-- 150 sessions covered only part of the 21 days (279 fell in the window on 11 December 2026).
-- The worker now merges them per venue, weekday and time, so the whole window fits.
-- Same functions as 115 with the cap raised.

create or replace function public.get_agent_context(p_conversation_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'today', (now() at time zone 'Asia/Kuala_Lumpur')::date,
    'phone', coalesce(nullif(ct.phone, ''), case when w.chat_id like '%@c.us' then '+' || split_part(w.chat_id, '@', 1) end),
    'memory', (select jsonb_build_object('language', m.language, 'interest', m.interest)
      from app_private.customer_memories m where m.contact_id = ct.id),
    'students', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'age', s.age,
        'enrolled', s.enrolled)) from public.students s where s.contact_id = ct.id and s.account_id = c.account_id), '[]'),
    'bookings', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'revision', b.revision, 'status', b.status,
        'student', s.name, 'sessionId', b.session_id, 'startAt', to_char(cs.start_at at time zone 'Asia/Kuala_Lumpur', 'YYYY-MM-DD"T"HH24:MI:SS"+08:00"'), 'class', k.name, 'venue', v.name))
      from public.trial_bookings b
      join public.students s on s.id = b.student_id and s.contact_id = ct.id
      join public.class_sessions cs on cs.id = b.session_id
      join public.class_types k on k.id = cs.class_type_id
      join public.venues v on v.id = cs.venue_id
      where b.account_id = c.account_id), '[]'),
    'draft', (select jsonb_build_object('action', d.action_type, 'status', d.status, 'fields', d.fields)
      from app_private.booking_drafts d where d.conversation_id = c.id
        and d.status in ('COLLECTING', 'AWAITING_CONFIRMATION') and d.expires_at > now()),
    'confirmationTemplate', (select s.trial_confirmation_template from public.business_settings s where s.account_id = c.account_id),
    'sessions', coalesce((select jsonb_agg(x order by x->>'startAt') from (
      select jsonb_build_object('id', cs.id, 'startAt', to_char(cs.start_at at time zone 'Asia/Kuala_Lumpur', 'YYYY-MM-DD"T"HH24:MI:SS"+08:00"'), 'endAt', to_char(cs.end_at at time zone 'Asia/Kuala_Lumpur', 'YYYY-MM-DD"T"HH24:MI:SS"+08:00"'), 'class', k.name,
        'minAge', k.min_age, 'maxAge', k.max_age, 'venue', v.name, 'area', a.name, 'address', v.address, 'maps', v.maps_url,
        -- Shown to the parent in the confirmed-booking message (owner decision 2026-12-09); the worker hides it from the model.
        'coach', (select jsonb_build_object('name', co.name, 'phone', co.phone)
          from public.coach_assignments ca join public.coaches co on co.id = ca.coach_id and co.active
          where ca.session_id = cs.id or (ca.session_id is null and ca.schedule_id = cs.schedule_id)
          order by ca.session_id is not null desc, ca.priority, co.name limit 1)) as x
      from public.class_sessions cs
      join public.class_types k on k.id = cs.class_type_id and k.active
      join public.venues v on v.id = cs.venue_id and v.active
      join public.areas a on a.id = v.area_id and a.active
      where cs.account_id = c.account_id and cs.status = 'SCHEDULED' and cs.trial_available
        and cs.start_at > now() and cs.start_at < now() + interval '21 days'
      order by cs.start_at limit 600) rows), '[]'),
    'pricing', coalesce((select jsonb_agg(jsonb_build_object('class', k.name, 'venue', v.name, 'amount', p.amount,
        'currency', p.currency, 'cycle', p.billing_cycle))
      from public.pricing_plans p
      join public.class_types k on k.id = p.class_type_id
      left join public.venues v on v.id = p.venue_id
      where p.account_id = c.account_id and p.active
        and p.effective_from <= (now() at time zone 'Asia/Kuala_Lumpur')::date
        and (p.effective_to is null or p.effective_to >= (now() at time zone 'Asia/Kuala_Lumpur')::date)), '[]'),
    'accountId', c.account_id
  )
  from public.conversations c
  join public.contacts ct on ct.id = c.contact_id and ct.account_id = c.account_id
  left join app_private.waha_contacts w on w.contact_id = ct.id
  where c.id = p_conversation_id;
$$;

create or replace function public.get_agent_test_context(p_account_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'today', (now() at time zone 'Asia/Kuala_Lumpur')::date,
    'phone', null, 'memory', null, 'students', '[]'::jsonb, 'bookings', '[]'::jsonb, 'draft', null,
    'sessions', coalesce((select jsonb_agg(x order by x->>'startAt') from (
      select jsonb_build_object('id', cs.id, 'startAt', to_char(cs.start_at at time zone 'Asia/Kuala_Lumpur', 'YYYY-MM-DD"T"HH24:MI:SS"+08:00"'), 'endAt', to_char(cs.end_at at time zone 'Asia/Kuala_Lumpur', 'YYYY-MM-DD"T"HH24:MI:SS"+08:00"'), 'class', k.name,
        'minAge', k.min_age, 'maxAge', k.max_age, 'venue', v.name, 'area', a.name, 'address', v.address, 'maps', v.maps_url,
        -- Shown to the parent in the confirmed-booking message (owner decision 2026-12-09); the worker hides it from the model.
        'coach', (select jsonb_build_object('name', co.name, 'phone', co.phone)
          from public.coach_assignments ca join public.coaches co on co.id = ca.coach_id and co.active
          where ca.session_id = cs.id or (ca.session_id is null and ca.schedule_id = cs.schedule_id)
          order by ca.session_id is not null desc, ca.priority, co.name limit 1)) as x
      from public.class_sessions cs
      join public.class_types k on k.id = cs.class_type_id and k.active
      join public.venues v on v.id = cs.venue_id and v.active
      join public.areas a on a.id = v.area_id and a.active
      where cs.account_id = p_account_id and cs.status = 'SCHEDULED' and cs.trial_available
        and cs.start_at > now() and cs.start_at < now() + interval '21 days'
      order by cs.start_at limit 600) rows), '[]'),
    'pricing', coalesce((select jsonb_agg(jsonb_build_object('class', k.name, 'venue', v.name, 'amount', p.amount,
        'currency', p.currency, 'cycle', p.billing_cycle))
      from public.pricing_plans p
      join public.class_types k on k.id = p.class_type_id
      left join public.venues v on v.id = p.venue_id
      where p.account_id = p_account_id and p.active
        and p.effective_from <= (now() at time zone 'Asia/Kuala_Lumpur')::date
        and (p.effective_to is null or p.effective_to >= (now() at time zone 'Asia/Kuala_Lumpur')::date)), '[]'),
    'accountId', p_account_id
  );
$$;
notify pgrst, 'reload schema';
