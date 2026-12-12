begin;

create function app_private.trial_reminder_route_open(p_conversation uuid, p_now timestamptz)
returns boolean language sql stable set search_path = '' as $$
  select coalesce((
    select case when w.contact_id is not null then
      coalesce(binding.enabled and binding.account_id = c.account_id
        and binding.purpose <> 'COACH_NOTIFICATION', false)
    else exists (
      select from app_private.inbound_processing_events e
      join public.messages m on m.id = e.message_id
      join public.whatsapp_config cfg on cfg.account_id = e.account_id
        and cfg.phone_number_id = e.meta_phone_number_id and cfg.status = 'connected'
      where e.conversation_id = c.id and e.account_id = c.account_id
        and m.created_at > p_now - interval '24 hours' and m.created_at <= p_now
    ) end
    from public.conversations c
    left join app_private.waha_contacts w on w.contact_id = c.contact_id
    left join app_private.waha_connections binding on binding.session_name = w.session_name
    where c.id = p_conversation
  ), false);
$$;
revoke all on function app_private.trial_reminder_route_open(uuid, timestamptz) from public, anon, authenticated;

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
    if b.handling_mode = 'AI' and app_private.trial_reminder_route_open(b.conversation_id, p_now) then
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
        || case when b.conversation_id is null then ' (no WhatsApp conversation)' when b.handling_mode <> 'AI' then ' (an admin owns the chat)'
          else ' (WhatsApp is unavailable or the Meta service window is closed)' end);
    end if;
    insert into app_private.trial_reminders(booking_id, session_id, outbox_id) values (b.id, b.session_id, outbox);
  end loop;
  return queued;
end;
$$;

create or replace function public.ai_reply_still_wanted(p_id uuid, p_token uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare wanted boolean; reminder app_private.ai_reply_outbox%rowtype;
begin
  select c.ownership_version is not distinct from o.ownership_version
      and (o.kind <> 'REPLY' or (c.handling_mode = 'AI' and p.message_revision is not distinct from o.message_revision))
      and (o.kind <> 'TRIAL_REMINDER' or app_private.trial_reminder_current(o.id))
    into wanted
    from app_private.ai_reply_outbox o
    join public.conversations c on c.id = o.conversation_id
    left join app_private.conversation_pending p on p.conversation_id = o.conversation_id
    where o.id = p_id and o.dispatch_token = p_token and o.status = 'PROCESSING'
      and o.dispatch_until > statement_timestamp();

  if wanted then
    select * into reminder from app_private.ai_reply_outbox
    where id = p_id and kind = 'TRIAL_REMINDER';
    if found and not app_private.trial_reminder_route_open(reminder.conversation_id, statement_timestamp()) then
      insert into public.action_items(account_id, kind, ref_id, detail)
      select reminder.account_id, 'TRIAL_REMINDER_MANUAL', r.booking_id,
        'WhatsApp is unavailable or the Meta service window is closed.'
      from app_private.trial_reminders r where r.outbox_id = p_id
      on conflict (account_id, kind, ref_id) where resolved_at is null do nothing;
      wanted := false;
    end if;
  end if;
  if wanted is false then
    update app_private.ai_reply_outbox
    set status = 'SKIPPED', dispatch_token = null, dispatch_until = null
    where id = p_id and dispatch_token = p_token and status = 'PROCESSING';
  end if;
  return coalesce(wanted, false);
end;
$$;

create function app_private.raise_skipped_trial_reminder()
returns trigger language plpgsql set search_path = '' as $$
begin
  insert into public.action_items(account_id, kind, ref_id, detail)
  select b.account_id, 'TRIAL_REMINDER_MANUAL', b.id,
    'Verify the current trial ' || b.reference || ' and remind the family.'
  from app_private.trial_reminders r
  join public.trial_bookings b on b.id = r.booking_id and b.session_id = r.session_id
  join public.class_sessions cs on cs.id = r.session_id and cs.account_id = b.account_id
  where r.outbox_id = new.id and b.account_id = new.account_id
    and b.status = 'CONFIRMED' and cs.status = 'SCHEDULED'
    and cs.start_at > statement_timestamp()
  on conflict (account_id, kind, ref_id) where resolved_at is null do nothing;
  return null;
end;
$$;
revoke all on function app_private.raise_skipped_trial_reminder() from public, anon, authenticated;
create trigger raise_skipped_trial_reminder after update of status on app_private.ai_reply_outbox
for each row when (new.kind = 'TRIAL_REMINDER' and new.status = 'SKIPPED' and old.status <> new.status)
execute function app_private.raise_skipped_trial_reminder();

create or replace function public.trial_reminder_statuses(p_account_id uuid, p_booking_ids uuid[])
returns table (booking_id uuid, status text)
language sql stable security definer set search_path = '' as $$
  select r.booking_id, case
      when r.outbox_id is null then 'MANUAL'
      when o.status in ('PENDING', 'PROCESSING') then 'QUEUED'
      when o.status in ('SENT', 'DELIVERED') then 'SENT'
      when o.status = 'SKIPPED' and exists (
        select from public.action_items a where a.account_id = t.account_id
          and a.kind = 'TRIAL_REMINDER_MANUAL' and a.ref_id = r.booking_id and a.resolved_at is null
      ) then 'MANUAL'
      when o.status = 'SKIPPED' then 'SKIPPED'
      else 'FAILED' end
  from app_private.trial_reminders r
  join public.trial_bookings t on t.id = r.booking_id and t.session_id = r.session_id and t.account_id = p_account_id
  left join app_private.ai_reply_outbox o on o.id = r.outbox_id
  where r.booking_id = any(p_booking_ids);
$$;

notify pgrst, 'reload schema';
commit;
