-- Reminder text editable in Academy settings, and reminder status for the Trials page.
-- Defaults live in src/lib/ai/confirmation-template.ts (DEFAULT_REMINDERS); the worker passes them in.
begin;

alter table public.business_settings add column if not exists trial_reminder_template jsonb not null default '{}'
  check (jsonb_typeof(trial_reminder_template) = 'object' and length(trial_reminder_template::text) < 12000);

drop function if exists public.queue_trial_reminders(timestamptz);
drop function if exists app_private.trial_reminder_text(text, text, text, timestamptz, text, text);

create or replace function app_private.render_trial_reminder(
  p_template text, p_language text, p_name text, p_student text, p_start timestamptz, p_venue text, p_class text
) returns text language sql immutable set search_path = '' as $$
  with t as (select p_start at time zone 'Asia/Kuala_Lumpur' as l)
  select replace(replace(replace(replace(replace(replace(p_template,
    '{name}', p_name), '{student}', p_student), '{venue}', p_venue), '{class}', p_class),
    '{date}', case p_language
      when 'zh' then to_char(l, 'FMMM月FMDD日') || '（周' || (array['日','一','二','三','四','五','六'])[extract(dow from l)::int + 1] || '）'
      when 'ms' then (array['Ahad','Isnin','Selasa','Rabu','Khamis','Jumaat','Sabtu'])[extract(dow from l)::int + 1] || ', ' || to_char(l, 'FMDD/FMMM/YYYY')
      else to_char(l, 'FMDay, FMDD Mon') end),
    '{time}', case p_language when 'zh' then to_char(l, 'HH24:MI') else to_char(l, 'FMHH12:MI AM') end)
  from t;
$$;

-- From 10:00 Kuala Lumpur time, queue one reminder per confirmed trial tomorrow booked before today. The saved
-- template for the customer's language wins, else p_defaults ({"en": ..., "zh": ..., "ms": ...}).
-- A chat an admin owns, or a student with no conversation, becomes an action item to remind by hand.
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
      cs.start_at, v.name as venue, ct.name as class_name, c.id as conversation_id, c.handling_mode,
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
    if b.handling_mode = 'AI' then
      lang := coalesce(b.language, 'en');
      template := coalesce(nullif(b.saved->>lang, ''), nullif(p_defaults->>lang, ''), p_defaults->>'en');
      insert into app_private.ai_reply_outbox
        (account_id, conversation_id, message_revision, ownership_version, reply_text, kind)
      values (b.account_id, b.conversation_id,
        coalesce((select p.message_revision from app_private.conversation_pending p where p.conversation_id = b.conversation_id), 0),
        b.ownership_version,
        app_private.render_trial_reminder(template, lang, b.greet, b.student, b.start_at, b.venue, b.class_name), 'TRIAL_REMINDER')
      returning id into outbox;
      queued := queued + 1;
    else
      perform app_private.raise_action(b.account_id, 'TRIAL_REMINDER_MANUAL', b.id,
        'Remind ' || b.student || ' about tomorrow''s trial ' || b.reference
        || case when b.conversation_id is null then ' (no WhatsApp conversation)' else ' (an admin owns the chat)' end);
    end if;
    insert into app_private.trial_reminders(booking_id, session_id, outbox_id) values (b.id, b.session_id, outbox);
  end loop;
  return queued;
end;
$$;

-- Reminder state of each booking's current session: QUEUED, SENT, FAILED, SKIPPED or MANUAL.
create or replace function public.trial_reminder_statuses(p_account_id uuid, p_booking_ids uuid[])
returns table (booking_id uuid, status text)
language sql stable security definer set search_path = '' as $$
  select r.booking_id, case
      when r.outbox_id is null then 'MANUAL'
      when o.status in ('PENDING', 'PROCESSING') then 'QUEUED'
      when o.status in ('SENT', 'DELIVERED') then 'SENT'
      when o.status = 'SKIPPED' then 'SKIPPED'
      else 'FAILED' end
  from app_private.trial_reminders r
  join public.trial_bookings t on t.id = r.booking_id and t.session_id = r.session_id and t.account_id = p_account_id
  left join app_private.ai_reply_outbox o on o.id = r.outbox_id
  where r.booking_id = any(p_booking_ids);
$$;

revoke all on function public.queue_trial_reminders(jsonb, timestamptz), public.trial_reminder_statuses(uuid, uuid[])
  from public, anon, authenticated;
grant execute on function public.queue_trial_reminders(jsonb, timestamptz), public.trial_reminder_statuses(uuid, uuid[])
  to service_role;
revoke all on function app_private.render_trial_reminder(text, text, text, text, timestamptz, text, text) from public, anon, authenticated;

commit;
