-- Day-before trial reminder to the parent (owner request 2026-12-10; lifts SPEC Q17 for reminders only).
-- The reminder goes through the AI reply outbox, so it uses the conversation's own route, shows in the Inbox,
-- is skipped if an admin takes over before it is sent, and a failed send becomes an action item.
begin;

alter table app_private.ai_reply_outbox drop constraint ai_reply_outbox_kind_check,
  add constraint ai_reply_outbox_kind_check check (kind in ('REPLY', 'HANDOFF_NOTICE', 'TRIAL_REMINDER'));
-- Two children in one conversation, or reminders a week apart with no new message, share a revision.
alter table app_private.ai_reply_outbox drop constraint ai_reply_outbox_revision_kind_key;
create unique index ai_reply_outbox_revision_kind_key on app_private.ai_reply_outbox(conversation_id, message_revision, kind)
  where kind <> 'TRIAL_REMINDER';

-- One reminder per booking and session; a rescheduled trial is reminded again for its new date.
create table app_private.trial_reminders (
  booking_id uuid not null references public.trial_bookings(id) on delete cascade,
  session_id uuid not null,
  outbox_id uuid references app_private.ai_reply_outbox(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (booking_id, session_id)
);
alter table app_private.trial_reminders enable row level security;
revoke all on app_private.trial_reminders from public, anon, authenticated;

create or replace function app_private.trial_reminder_text(
  p_language text, p_parent text, p_student text, p_start timestamptz, p_venue text, p_class text
) returns text language sql immutable set search_path = '' as $$
  with t as (select p_start at time zone 'Asia/Kuala_Lumpur' as l)
  select case coalesce(p_language, 'en')
    when 'zh' then
      '您好 ' || coalesce(p_parent, p_student) || '！温馨提醒：' || case when p_parent is null then '您' else p_student || ' ' end
      || '的免费试课就在明天 🏸' || E'\n'
      || '📅 ' || to_char(l, 'FMMM月FMDD日') || '（周' || (array['日','一','二','三','四','五','六'])[extract(dow from l)::int + 1] || '）' || E'\n'
      || '⏰ ' || to_char(l, 'HH24:MI') || E'\n'
      || '📍 ' || p_venue || E'\n' || '📚 ' || p_class || E'\n\n'
      || '请穿运动服和包头运动鞋，带足饮用水；有球拍的话请带来。需要更改或取消，直接回复这里即可。明天见！'
    when 'ms' then
      'Hai ' || coalesce(p_parent, p_student) || '! Peringatan: kelas percubaan percuma '
      || case when p_parent is null then 'anda' else p_student end || ' adalah esok 🏸' || E'\n'
      || '📅 ' || (array['Ahad','Isnin','Selasa','Rabu','Khamis','Jumaat','Sabtu'])[extract(dow from l)::int + 1]
      || ', ' || to_char(l, 'FMDD/FMMM/YYYY') || E'\n'
      || '⏰ ' || to_char(l, 'FMHH12:MI AM') || E'\n'
      || '📍 ' || p_venue || E'\n' || '📚 ' || p_class || E'\n\n'
      || 'Sila pakai pakaian sukan dan kasut sukan bertutup, bawa air minuman yang cukup dan raket jika ada. Perlu tukar atau batal? Balas sahaja di sini. Jumpa esok!'
    else
      'Hi ' || coalesce(p_parent, p_student) || '! A friendly reminder: '
      || case when p_parent is null then 'your' else p_student || '''s' end || ' free trial class is tomorrow 🏸' || E'\n'
      || '📅 ' || to_char(l, 'FMDay, FMDD Mon') || E'\n'
      || '⏰ ' || to_char(l, 'FMHH12:MI AM') || E'\n'
      || '📍 ' || p_venue || E'\n' || '📚 ' || p_class || E'\n\n'
      || 'Please wear sports attire and covered sports shoes, and bring enough water and a racket if you have one. Need to change or cancel? Just reply here. See you tomorrow!'
    end
  from t;
$$;

-- Called by the worker every few minutes. From 10:00 Kuala Lumpur time it queues a reminder for each confirmed
-- trial tomorrow that was booked before today (a same-day booking has just had its confirmation).
-- A conversation an admin owns, or a booking with no conversation, becomes an action item to remind by hand.
create or replace function public.queue_trial_reminders(p_now timestamptz default now())
returns int language plpgsql security definer set search_path = '' as $$
declare
  local_now timestamp := p_now at time zone 'Asia/Kuala_Lumpur';
  b record;
  outbox uuid;
  queued int := 0;
begin
  if local_now::time < time '10:00' then return 0; end if;
  for b in
    select t.id, t.account_id, t.session_id, t.reference, s.name as student,
      case when s.age < 18 then nullif(btrim(s.parent_name), '') end as parent,
      cs.start_at, v.name as venue, ct.name as class_name, c.id as conversation_id, c.handling_mode,
      c.ownership_version, (select m.language from app_private.customer_memories m where m.contact_id = c.contact_id) as language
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
      insert into app_private.ai_reply_outbox
        (account_id, conversation_id, message_revision, ownership_version, reply_text, kind)
      values (b.account_id, b.conversation_id,
        coalesce((select p.message_revision from app_private.conversation_pending p where p.conversation_id = b.conversation_id), 0),
        b.ownership_version,
        app_private.trial_reminder_text(b.language, b.parent, b.student, b.start_at, b.venue, b.class_name), 'TRIAL_REMINDER')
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

revoke all on function public.queue_trial_reminders(timestamptz) from public, anon, authenticated;
grant execute on function public.queue_trial_reminders(timestamptz) to service_role;
revoke all on function app_private.trial_reminder_text(text, text, text, timestamptz, text, text) from public, anon, authenticated;

commit;
