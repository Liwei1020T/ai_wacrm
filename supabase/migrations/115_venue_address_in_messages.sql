-- Parents get the venue address, a map link and (in the reminder) the booking reference.
-- get_agent_context (091) and get_agent_test_context (099): sessions also carry the venue address and map link.
-- queue_trial_reminders (111): renders {address} {maps} {reference} through a new render_trial_reminder overload.
begin;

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
      order by cs.start_at limit 150) rows), '[]'),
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
      order by cs.start_at limit 150) rows), '[]'),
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

-- {address} {maps} {reference}: a line whose field is empty is left out, as in the confirmation template.
create or replace function app_private.render_trial_reminder(
  p_template text, p_language text, p_name text, p_student text, p_start timestamptz, p_venue text, p_class text,
  p_address text, p_maps text, p_reference text
) returns text language plpgsql immutable set search_path = '' as $$
declare
  t text := p_template;
  f record;
begin
  for f in select * from (values ('address', p_address), ('maps', p_maps), ('reference', p_reference)) v(k, val) loop
    if nullif(btrim(f.val), '') is null then
      t := regexp_replace(t, '^[^\n]*\{' || f.k || '\}[^\n]*(\n|$)', '', 'gn');
    else
      t := replace(t, '{' || f.k || '}', f.val);
    end if;
  end loop;
  return app_private.render_trial_reminder(t, p_language, p_name, p_student, p_start, p_venue, p_class);
end;
$$;
revoke all on function app_private.render_trial_reminder(text, text, text, text, timestamptz, text, text, text, text, text)
  from public, anon, authenticated;

create or replace function public.queue_trial_reminders(p_defaults jsonb, p_now timestamptz default now())
returns int language plpgsql security definer set search_path = '' as $$
declare
  local_now timestamp := p_now at time zone 'Asia/Kuala_Lumpur';
  b record;
  lang text;
  template text;
  outbox uuid;
  queued int := 0;
begin
  if nullif(p_defaults->>'en', '') is null then raise exception 'Reminder defaults are missing'; end if;
  if local_now::time < time '10:00' then return 0; end if;
  for b in
    select t.id, t.account_id, t.session_id, t.reference, s.name as student,
      coalesce(case when s.age < 18 then nullif(btrim(s.parent_name), '') end, s.name) as greet,
      cs.start_at, v.name as venue, v.address, v.maps_url, ct.name as class_name, c.id as conversation_id, c.handling_mode,
      c.ownership_version, (select m.language from app_private.customer_memories m where m.contact_id = c.contact_id) as language,
      (select bs.trial_reminder_template from public.business_settings bs where bs.account_id = t.account_id) as saved
    from public.trial_bookings t
    join public.students s on s.id = t.student_id
    join public.class_sessions cs on cs.id = t.session_id
    join public.venues v on v.id = cs.venue_id
    join public.class_types ct on ct.id = cs.class_type_id
    -- An admin-made booking has no conversation of its own: use the student's latest one.
    left join lateral (
      select x.id, x.contact_id, x.handling_mode, x.ownership_version from public.conversations x
      where x.account_id = t.account_id
        and (x.id = t.conversation_id or (t.conversation_id is null and x.contact_id = s.contact_id))
      order by x.last_message_at desc nulls last limit 1
    ) c on true
    where t.status = 'CONFIRMED' and cs.status = 'SCHEDULED'
      and cs.local_date = local_now::date + 1
      and (t.created_at at time zone 'Asia/Kuala_Lumpur')::date < local_now::date
      and not exists (select from app_private.trial_reminders r where r.booking_id = t.id and r.session_id = t.session_id)
    for update of t skip locked
  loop
    outbox := null;
    if b.handling_mode = 'AI' and app_private.trial_reminder_route_open(b.conversation_id, p_now) then
      lang := coalesce(b.language, 'en');
      template := coalesce(nullif(b.saved->>lang, ''), nullif(p_defaults->>lang, ''), p_defaults->>'en');
      insert into app_private.ai_reply_outbox
        (account_id, conversation_id, message_revision, ownership_version, reply_text, kind)
      values (b.account_id, b.conversation_id,
        coalesce((select p.message_revision from app_private.conversation_pending p where p.conversation_id = b.conversation_id), 0),
        b.ownership_version,
        app_private.render_trial_reminder(template, lang, b.greet, b.student, b.start_at, b.venue, b.class_name,
          b.address, b.maps_url, b.reference), 'TRIAL_REMINDER')
      returning id into outbox;
      queued := queued + 1;
    else
      perform app_private.raise_action(b.account_id, 'TRIAL_REMINDER_MANUAL', b.id,
        'Remind ' || b.student || ' about tomorrow''s trial ' || b.reference
        || case when b.conversation_id is null then ' (no WhatsApp conversation)' when b.handling_mode <> 'AI' then ' (an admin owns the chat)'
          else ' (WhatsApp is unavailable or the Meta service window is closed)' end);
    end if;
    insert into app_private.trial_reminders(booking_id, session_id, outbox_id) values (b.id, b.session_id, outbox);
  end loop;
  return queued;
end;
$$;

commit;
