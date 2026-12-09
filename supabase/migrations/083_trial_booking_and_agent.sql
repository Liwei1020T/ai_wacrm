-- SPEC §8 booking state machine and §11 coach notifications.
begin;

create table public.students (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  contact_id uuid references public.contacts(id) on delete set null,
  name text not null check (btrim(name) <> ''),
  age int not null check (age between 2 and 99),
  parent_name text,
  contact_phone text not null check (contact_phone ~ '^\+?[0-9]{8,15}$'),
  level text, notes text,
  enrolled boolean not null default false,
  created_at timestamptz not null default now(),
  unique (id, account_id),
  check (age >= 18 or nullif(btrim(parent_name), '') is not null)
);
create index on public.students(account_id, contact_id);

create table public.trial_bookings (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  reference text not null,
  student_id uuid not null,
  conversation_id uuid references public.conversations(id) on delete set null,
  session_id uuid not null,
  status text not null default 'CONFIRMED' check (status in ('CONFIRMED', 'COMPLETED', 'CANCELLED', 'NO_SHOW')),
  revision int not null default 1,
  source text not null check (source in ('AI', 'ADMIN')),
  confirmation_message_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, account_id), unique (account_id, reference),
  foreign key (student_id, account_id) references public.students(id, account_id),
  foreign key (session_id, account_id) references public.class_sessions(id, account_id)
);
create unique index trial_bookings_one_confirmed on public.trial_bookings(account_id, student_id) where status = 'CONFIRMED';
create index on public.trial_bookings(account_id, session_id);

create table public.booking_history (
  id bigint generated always as identity primary key,
  account_id uuid not null references public.accounts(id) on delete cascade,
  booking_id uuid not null references public.trial_bookings(id) on delete cascade,
  action text not null,
  actor_type text not null check (actor_type in ('AI', 'ADMIN')),
  actor_id uuid,
  reason text,
  session_id uuid not null,
  revision int not null,
  created_at timestamptz not null default now()
);

create table public.coach_notifications (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  booking_id uuid not null references public.trial_bookings(id) on delete cascade,
  booking_revision int not null,
  coach_id uuid not null,
  event text not null check (event in ('TRIAL_CREATED', 'TRIAL_RESCHEDULED', 'TRIAL_CANCELLED', 'TRIAL_ASSIGNMENT_CHANGED')),
  params jsonb not null,
  body text not null,
  status text not null default 'PENDING'
    check (status in ('PENDING', 'PROCESSING', 'SENT', 'FAILED', 'UNKNOWN', 'SKIPPED')),
  attempts int not null default 0,
  provider_message_id text,
  dispatch_token uuid,
  dispatch_until timestamptz,
  created_at timestamptz not null default now(),
  unique (booking_id, booking_revision, coach_id, event),
  foreign key (coach_id, account_id) references public.coaches(id, account_id) on delete cascade
);

do $$
declare t text;
begin
  foreach t in array array['students','trial_bookings','booking_history','coach_notifications'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for select using (is_account_member(account_id))', t || '_select', t);
    execute format('revoke insert, update, delete on public.%I from anon, authenticated', t);
  end loop;
end $$;

alter table app_private.waha_connections
  add column purpose text not null default 'CUSTOMER_SUPPORT'
    check (purpose in ('CUSTOMER_SUPPORT', 'COACH_NOTIFICATION', 'BOTH')),
  add column phone text check (phone ~ '^\+[1-9][0-9]{7,14}$');
-- One active sender per number (QA-04, WAHA side).
create unique index waha_one_sender_per_number on app_private.waha_connections(phone) where enabled;

create function app_private.session_coaches(p_session uuid)
returns setof uuid language sql stable set search_path = '' as $$
  with s as (select id, schedule_id from public.class_sessions where id = p_session),
  specific as (
    select a.coach_id from public.coach_assignments a join s on a.session_id = s.id where a.notify
  )
  select coach_id from specific
  union
  select a.coach_id from public.coach_assignments a join s on a.schedule_id = s.schedule_id
  where a.notify and not exists (select from specific);
$$;

create function app_private.notify_coaches(p_booking uuid, p_event text, p_coaches uuid[])
returns void language plpgsql set search_path = '' as $$
declare
  info record;
  made int;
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

  insert into public.coach_notifications(account_id, booking_id, booking_revision, coach_id, event, params, body)
  select info.account_id, p_booking, info.revision, c.id, p_event,
    jsonb_build_array(info.reference, info.student || ' (Age ' || info.age || ')', info.class, info.venue, info.day, info.hours),
    concat_ws(E'\n',
      case p_event when 'TRIAL_CREATED' then 'NEW TRIAL BOOKING' when 'TRIAL_RESCHEDULED' then 'TRIAL RESCHEDULED'
        when 'TRIAL_CANCELLED' then 'TRIAL CANCELLED' else 'TRIAL COACH ASSIGNMENT CHANGED' end,
      'Booking: ' || info.reference,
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

-- Single write path for new bookings. Caller holds any conversation lock first.
create function app_private.create_trial_booking(
  p_account uuid, p_student uuid, p_session uuid, p_conversation uuid,
  p_source text, p_actor uuid, p_confirmation uuid, p_reason text
)
returns uuid language plpgsql set search_path = '' as $$
declare
  student public.students%rowtype;
  session public.class_sessions%rowtype;
  booking_id uuid := gen_random_uuid();
begin
  select * into student from public.students where id = p_student and account_id = p_account for update;
  if not found then raise exception 'STUDENT_NOT_FOUND' using errcode = 'P0002'; end if;
  if student.enrolled then raise exception 'ALREADY_ENROLLED' using errcode = 'PT409'; end if;
  if exists (select from public.trial_bookings where student_id = p_student and status = 'CONFIRMED') then
    raise exception 'ALREADY_BOOKED' using errcode = 'PT409';
  end if;
  if exists (select from public.trial_bookings where student_id = p_student and status = 'COMPLETED') then
    raise exception 'TRIAL_USED' using errcode = 'PT409';
  end if;
  -- NO_SHOW is an admin decision: the AI hands off, an admin supplies a reason.
  if exists (select from public.trial_bookings where student_id = p_student and status = 'NO_SHOW')
    and (p_source <> 'ADMIN' or nullif(btrim(p_reason), '') is null) then
    raise exception 'NO_SHOW_REVIEW' using errcode = 'PT409';
  end if;
  select * into session from public.class_sessions where id = p_session and account_id = p_account for share;
  if not found or session.status <> 'SCHEDULED' or not session.trial_available
    or session.start_at <= clock_timestamp() then
    raise exception 'SESSION_UNAVAILABLE' using errcode = 'PT409';
  end if;

  insert into public.trial_bookings
    (id, account_id, reference, student_id, conversation_id, session_id, source, confirmation_message_id)
  values (booking_id, p_account,
    'TR-' || to_char(session.local_date, 'YYYYMMDD') || '-' || upper(left(replace(booking_id::text, '-', ''), 6)),
    p_student, p_conversation, p_session, p_source, p_confirmation);
  insert into public.booking_history(account_id, booking_id, action, actor_type, actor_id, reason, session_id, revision)
  values (p_account, booking_id, 'CREATED', p_source, p_actor, p_reason, p_session, 1);
  perform app_private.notify_coaches(booking_id, 'TRIAL_CREATED',
    array(select app_private.session_coaches(p_session)));
  return booking_id;
end;
$$;

create function app_private.change_trial_booking(
  p_account uuid, p_booking uuid, p_expected_revision int, p_action text, p_session uuid,
  p_source text, p_actor uuid, p_reason text
)
returns void language plpgsql set search_path = '' as $$
declare
  booking public.trial_bookings%rowtype;
  old_session public.class_sessions%rowtype;
  new_session public.class_sessions%rowtype;
  recipients uuid[];
begin
  perform 1 from public.students s join public.trial_bookings b on b.student_id = s.id
  where b.id = p_booking and b.account_id = p_account for update of s;
  select * into booking from public.trial_bookings where id = p_booking and account_id = p_account for update;
  if not found then raise exception 'BOOKING_NOT_FOUND' using errcode = 'P0002'; end if;
  if booking.revision is distinct from p_expected_revision then
    raise exception 'BOOKING_CHANGED' using errcode = 'PT409';
  end if;
  if booking.status <> 'CONFIRMED' then raise exception 'BOOKING_CLOSED' using errcode = 'PT409'; end if;
  select * into strict old_session from public.class_sessions where id = booking.session_id for share;
  -- Customers may only change before class starts; admins correct records with a reason.
  if p_source = 'AI' and old_session.start_at <= clock_timestamp() then
    raise exception 'CLASS_STARTED' using errcode = 'PT409';
  end if;
  recipients := array(select app_private.session_coaches(booking.session_id));

  if p_action = 'RESCHEDULE' then
    select * into new_session from public.class_sessions where id = p_session and account_id = p_account for share;
    if not found or new_session.status <> 'SCHEDULED' or not new_session.trial_available
      or new_session.start_at <= clock_timestamp() or new_session.id = booking.session_id then
      raise exception 'SESSION_UNAVAILABLE' using errcode = 'PT409';
    end if;
    update public.trial_bookings set session_id = p_session, revision = revision + 1, updated_at = now()
    where id = p_booking;
    recipients := recipients || array(select app_private.session_coaches(p_session));
  elsif p_action in ('CANCEL', 'COMPLETE', 'NO_SHOW') then
    if p_action <> 'CANCEL' and (p_source <> 'ADMIN' or old_session.start_at > clock_timestamp()) then
      raise exception 'RESULT_TOO_EARLY' using errcode = 'PT409';
    end if;
    update public.trial_bookings set revision = revision + 1, updated_at = now(),
      status = case p_action when 'CANCEL' then 'CANCELLED' when 'COMPLETE' then 'COMPLETED' else 'NO_SHOW' end
    where id = p_booking;
  else
    raise exception 'INVALID_ACTION' using errcode = '22023';
  end if;

  insert into public.booking_history(account_id, booking_id, action, actor_type, actor_id, reason, session_id, revision)
  values (p_account, p_booking, p_action, p_source, p_actor, p_reason,
    case when p_action = 'RESCHEDULE' then p_session else booking.session_id end, booking.revision + 1);
  update public.coach_notifications set status = 'SKIPPED'
  where booking_id = p_booking and status = 'PENDING' and booking_revision <= booking.revision;
  if p_action = 'RESCHEDULE' then
    perform app_private.notify_coaches(p_booking, 'TRIAL_RESCHEDULED', recipients);
  elsif p_action = 'CANCEL' then
    perform app_private.notify_coaches(p_booking, 'TRIAL_CANCELLED', recipients);
  end if;
end;
$$;

create function app_private.require_admin(p_account uuid, p_actor uuid)
returns void language plpgsql set search_path = '' as $$
begin
  perform 1 from public.profiles p where p.user_id = p_actor and p.account_id = p_account
    and p.account_role in ('owner', 'admin') for share;
  if not found then raise exception 'ADMIN_REQUIRED' using errcode = '42501'; end if;
end;
$$;

create function public.admin_create_booking(
  p_account_id uuid, p_actor_id uuid, p_student_id uuid, p_session_id uuid, p_reason text
)
returns uuid language plpgsql security definer set search_path = '' as $$
begin
  perform app_private.require_admin(p_account_id, p_actor_id);
  return app_private.create_trial_booking(
    p_account_id, p_student_id, p_session_id, null, 'ADMIN', p_actor_id, null, p_reason);
end;
$$;

create function public.admin_change_booking(
  p_account_id uuid, p_actor_id uuid, p_booking_id uuid, p_expected_revision int,
  p_action text, p_session_id uuid, p_reason text
)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app_private.require_admin(p_account_id, p_actor_id);
  perform app_private.change_trial_booking(
    p_account_id, p_booking_id, p_expected_revision, p_action, p_session_id, 'ADMIN', p_actor_id, p_reason);
end;
$$;

-- A changed class never silently rewrites a promise (QA-26).
create function app_private.flag_booked_session_change()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (new.start_at, new.end_at, new.venue_id, new.status, new.class_type_id)
     is distinct from (old.start_at, old.end_at, old.venue_id, old.status, old.class_type_id) then
    new.revision := old.revision + 1;
    if exists (select from public.trial_bookings where session_id = new.id and status = 'CONFIRMED') then
      perform app_private.raise_action(new.account_id, 'SESSION_CHANGED', new.id,
        coalesce(new.exception_reason, 'Booked session changed; contact the families'));
    end if;
  end if;
  return new;
end;
$$;
create trigger flag_booked_session_change before update on public.class_sessions
for each row execute function app_private.flag_booked_session_change();

create function app_private.notify_assignment_change()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  a public.coach_assignments%rowtype := coalesce(new, old);
  booking record;
begin
  for booking in
    select b.id from public.trial_bookings b join public.class_sessions s on s.id = b.session_id
    where b.status = 'CONFIRMED' and s.start_at > now() and (s.id = a.session_id or s.schedule_id = a.schedule_id)
  loop
    perform app_private.notify_coaches(booking.id, 'TRIAL_ASSIGNMENT_CHANGED', array[a.coach_id]);
    update public.action_items set resolved_at = now()
    where kind = 'COACH_UNASSIGNED' and ref_id = booking.id and resolved_at is null and tg_op = 'INSERT';
  end loop;
  return null;
end;
$$;
create trigger notify_assignment_change after insert or delete on public.coach_assignments
for each row when (pg_trigger_depth() = 0) execute function app_private.notify_assignment_change();

create function public.claim_coach_notification()
returns table (id uuid, account_id uuid, dispatch_token uuid, body text, params jsonb, phone text,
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

  return query
  select candidate.id, candidate.account_id, candidate.dispatch_token, candidate.body, candidate.params, c.phone,
    case when not (c.active and c.notify_opt_in) then null
      when w.session_name is not null then 'WAHA'
      when s.coach_template_name is not null and m.phone_number_id is not null then 'META' end,
    w.session_name, m.phone_number_id, s.coach_template_name, s.coach_template_language
  from public.coaches c
  left join public.business_settings s on s.account_id = c.account_id
  left join public.whatsapp_config m on m.account_id = c.account_id
  left join lateral (
    select x.session_name from app_private.waha_connections x
    where x.account_id = c.account_id and x.enabled and x.purpose in ('COACH_NOTIFICATION', 'BOTH')
    order by x.session_name limit 1
  ) w on true
  where c.id = candidate.coach_id
  limit 1;
end;
$$;

-- A confirmed failure retries up to three times; UNKNOWN waits for an admin.
create function public.finish_coach_notification(p_id uuid, p_token uuid, p_status text, p_provider_message_id text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  n public.coach_notifications%rowtype;
begin
  if p_status not in ('SENT', 'FAILED', 'UNKNOWN') then return false; end if;
  update public.coach_notifications
  set status = case when p_status = 'FAILED' and attempts < 3 then 'PENDING' else p_status end,
      provider_message_id = p_provider_message_id, dispatch_token = null, dispatch_until = null
  where id = p_id and status = 'PROCESSING' and dispatch_token = p_token
  returning * into n;
  if not found then return false; end if;
  if n.status in ('FAILED', 'UNKNOWN') then
    perform app_private.raise_action(n.account_id, 'NOTIFICATION_' || n.status, n.id, n.booking_id::text);
  end if;
  return true;
end;
$$;

create function public.admin_retry_coach_notification(p_account_id uuid, p_actor_id uuid, p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app_private.require_admin(p_account_id, p_actor_id);
  update public.coach_notifications set status = 'PENDING', attempts = 0, provider_message_id = null
  where id = p_id and account_id = p_account_id and status in ('FAILED', 'UNKNOWN');
  if not found then raise exception 'NOT_RETRYABLE' using errcode = 'PT409'; end if;
  update public.action_items set resolved_at = now(), resolved_by = p_actor_id
  where ref_id = p_id and kind like 'NOTIFICATION_%' and resolved_at is null;
end;
$$;

-- ---------- Agent drafts ----------
create table app_private.booking_drafts (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  action_type text not null check (action_type in ('CREATE', 'RESCHEDULE', 'CANCEL')),
  status text not null check (status in ('COLLECTING', 'AWAITING_CONFIRMATION', 'EXPIRED', 'COMMITTED')),
  fields jsonb not null,
  success_text text not null default '',
  ownership_version bigint not null,
  confirmation_outbound_id uuid references app_private.ai_reply_outbox(id) on delete set null,
  confirmation_inbound_message_id uuid,
  booking_id uuid,
  expires_at timestamptz not null default now() + interval '24 hours',
  created_at timestamptz not null default now()
);
create unique index booking_drafts_one_active on app_private.booking_drafts(conversation_id)
  where status in ('COLLECTING', 'AWAITING_CONFIRMATION');
alter table app_private.booking_drafts enable row level security;
revoke all on app_private.booking_drafts from public, anon, authenticated;

-- Everything the worker may show the model about one customer, scoped by the leased conversation.
create function public.get_agent_context(p_conversation_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'today', (now() at time zone 'Asia/Kuala_Lumpur')::date,
    'phone', coalesce(nullif(ct.phone, ''), case when w.chat_id like '%@c.us' then '+' || split_part(w.chat_id, '@', 1) end),
    'memory', (select jsonb_build_object('language', m.language, 'interest', m.interest)
      from app_private.customer_memories m where m.contact_id = ct.id),
    'students', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'age', s.age,
        'enrolled', s.enrolled)) from public.students s where s.contact_id = ct.id and s.account_id = c.account_id), '[]'),
    'bookings', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'revision', b.revision, 'status', b.status,
        'student', s.name, 'sessionId', b.session_id, 'startAt', cs.start_at, 'class', k.name, 'venue', v.name))
      from public.trial_bookings b
      join public.students s on s.id = b.student_id and s.contact_id = ct.id
      join public.class_sessions cs on cs.id = b.session_id
      join public.class_types k on k.id = cs.class_type_id
      join public.venues v on v.id = cs.venue_id
      where b.account_id = c.account_id), '[]'),
    'draft', (select jsonb_build_object('action', d.action_type, 'status', d.status, 'fields', d.fields)
      from app_private.booking_drafts d where d.conversation_id = c.id
        and d.status in ('COLLECTING', 'AWAITING_CONFIRMATION') and d.expires_at > now()),
    'sessions', coalesce((select jsonb_agg(x order by x->>'startAt') from (
      select jsonb_build_object('id', cs.id, 'startAt', cs.start_at, 'endAt', cs.end_at, 'class', k.name,
        'minAge', k.min_age, 'maxAge', k.max_age, 'venue', v.name, 'area', a.name) as x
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

create function app_private.is_confirmation(p_text text)
returns boolean language sql immutable set search_path = '' as $$
  select regexp_replace(lower(coalesce(p_text, '')), '[[:space:][:punct:]。！，、～]+', '', 'g') = any (array[
    'confirm', 'confirmed', 'iconfirm', 'yesconfirm', 'yesiconfirm',
    '确认', '確認', '我确认', '我確認', '确认预约', '確認預約',
    'sahkan', 'yasahkan', 'sayasahkan', 'yaconfirm']);
$$;

-- Deterministic commit: no model judgement is involved (SPEC §8.3).
create function public.try_confirm_draft(p_conversation_id uuid, p_lease_token uuid, p_message_revision bigint)
returns text language plpgsql security definer set search_path = '' as $$
declare
  conversation public.conversations%rowtype;
  draft app_private.booking_drafts%rowtype;
  summary_sent timestamptz;
  confirmation uuid;
  total int;
  confirming int;
  v_student uuid;
  v_booking uuid;
  failure text;
begin
  select * into conversation from public.conversations where id = p_conversation_id for update;
  perform 1 from app_private.conversation_pending where conversation_id = p_conversation_id
    and lease_token = p_lease_token and lease_until > statement_timestamp()
    and message_revision = p_message_revision for update;
  if not found or conversation.handling_mode <> 'AI' then return 'NONE'; end if;

  select * into draft from app_private.booking_drafts
  where conversation_id = p_conversation_id and status = 'AWAITING_CONFIRMATION' for update;
  if not found then return 'NONE'; end if;
  if draft.expires_at <= now() or draft.ownership_version <> conversation.ownership_version then
    update app_private.booking_drafts set status = 'EXPIRED' where id = draft.id;
    return 'NONE';
  end if;
  select sent_at into summary_sent from app_private.ai_reply_outbox
  where id = draft.confirmation_outbound_id and status in ('SENT', 'DELIVERED');
  if summary_sent is null then return 'NONE'; end if;

  select count(*), count(*) filter (where m.content_type = 'text' and m.reply_to_message_id is null
      and app_private.is_confirmation(m.content_text)), (array_agg(m.id order by e.received_at desc))[1]
  into total, confirming, confirmation
  from app_private.inbound_processing_events e join public.messages m on m.id = e.message_id
  where e.conversation_id = p_conversation_id and e.received_at > summary_sent;
  if total = 0 or confirming <> total then return 'NONE'; end if;

  begin
    if draft.action_type = 'CREATE' then
      v_student := nullif(draft.fields->>'studentId', '')::uuid;
      if v_student is null then
        select s.id into v_student from public.students s
        where s.account_id = conversation.account_id and s.contact_id = conversation.contact_id
          and lower(btrim(s.name)) = lower(btrim(draft.fields->>'studentName'));
      end if;
      if v_student is null then
        if exists (select from public.students s where s.account_id = conversation.account_id
            and s.contact_id is distinct from conversation.contact_id
            and lower(btrim(s.name)) = lower(btrim(draft.fields->>'studentName'))
            and s.age = (draft.fields->>'studentAge')::int) then
          raise exception 'DUPLICATE_IDENTITY' using errcode = 'PT409';
        end if;
        insert into public.students(account_id, contact_id, name, age, parent_name, contact_phone, level, notes)
        values (conversation.account_id, conversation.contact_id, btrim(draft.fields->>'studentName'),
          (draft.fields->>'studentAge')::int, draft.fields->>'parentName', draft.fields->>'contactPhone',
          draft.fields->>'level', draft.fields->>'notes')
        returning id into v_student;
      elsif not exists (select from public.students s where s.id = v_student
          and s.account_id = conversation.account_id and s.contact_id = conversation.contact_id) then
        raise exception 'STUDENT_NOT_FOUND' using errcode = 'PT409';
      end if;
      v_booking := app_private.create_trial_booking(conversation.account_id, v_student,
        (draft.fields->>'sessionId')::uuid, conversation.id, 'AI', null, confirmation, null);
    else
      v_booking := (draft.fields->>'bookingId')::uuid;
      if not exists (select from public.trial_bookings b join public.students s on s.id = b.student_id
          where b.id = v_booking and b.account_id = conversation.account_id
            and s.contact_id = conversation.contact_id) then
        raise exception 'BOOKING_NOT_FOUND' using errcode = 'PT409';
      end if;
      perform app_private.change_trial_booking(conversation.account_id, v_booking,
        (draft.fields->>'revision')::int, draft.action_type, nullif(draft.fields->>'sessionId', '')::uuid,
        'AI', null, null);
    end if;
  exception when sqlstate 'PT409' or sqlstate 'P0002' then
    get stacked diagnostics failure = message_text;
  end;

  if failure is not null then
    update app_private.booking_drafts set status = 'EXPIRED' where id = draft.id;
    if failure in ('ALREADY_ENROLLED', 'NO_SHOW_REVIEW', 'DUPLICATE_IDENTITY', 'CLASS_STARTED', 'TRIAL_USED') then
      perform app_private.request_handoff(p_conversation_id, failure);
      return 'HANDOFF';
    end if;
    return 'REJECTED:' || failure;
  end if;

  update app_private.booking_drafts set status = 'COMMITTED', confirmation_inbound_message_id = confirmation,
    booking_id = v_booking where id = draft.id;
  if app_private.stage_ai_reply(p_conversation_id, p_lease_token, p_message_revision, draft.success_text) is null then
    raise exception 'Lease lost during confirmation';
  end if;
  return 'COMMITTED';
end;
$$;

-- Applies one validated model turn. The server renders summaries and notices.
create function public.apply_agent_turn(
  p_conversation_id uuid, p_lease_token uuid, p_message_revision bigint, p_turn jsonb
)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  conversation public.conversations%rowtype;
  outbox uuid;
  draft_action text := p_turn #>> '{draft,action}';
begin
  select * into conversation from public.conversations where id = p_conversation_id for update;
  if p_turn->>'handoff' is not null then
    perform 1 from app_private.conversation_pending where conversation_id = p_conversation_id
      and lease_token = p_lease_token and lease_until > statement_timestamp()
      and message_revision = p_message_revision for update;
    if not found then return false; end if;
  else
    outbox := app_private.stage_ai_reply(p_conversation_id, p_lease_token, p_message_revision, p_turn->>'reply');
    if outbox is null then return false; end if;
  end if;

  insert into app_private.customer_memories as m (contact_id, account_id, language, interest)
  values (conversation.contact_id, conversation.account_id, p_turn->>'language', p_turn->>'interest')
  on conflict (contact_id) do update set language = coalesce(excluded.language, m.language),
    interest = coalesce(excluded.interest, m.interest), updated_at = now();

  update app_private.booking_drafts set status = case when draft_action is null then 'COLLECTING' else 'EXPIRED' end
  where conversation_id = p_conversation_id
    and status = any (case when draft_action is null then array['AWAITING_CONFIRMATION']
      else array['COLLECTING', 'AWAITING_CONFIRMATION'] end);
  if draft_action is not null and outbox is not null then
    insert into app_private.booking_drafts
      (account_id, conversation_id, action_type, status, fields, success_text, ownership_version,
       confirmation_outbound_id, expires_at)
    values (conversation.account_id, conversation.id, draft_action,
      case when (p_turn #>> '{draft,ready}')::boolean then 'AWAITING_CONFIRMATION' else 'COLLECTING' end,
      p_turn #> '{draft,fields}', coalesce(p_turn #>> '{draft,successText}', ''), conversation.ownership_version,
      outbox, least(now() + interval '24 hours', coalesce((select s.start_at from public.class_sessions s
        where s.id = nullif(p_turn #>> '{draft,fields,sessionId}', '')::uuid
          and s.account_id = conversation.account_id), now() + interval '24 hours')));
  end if;
  if p_turn->>'handoff' is not null then
    perform app_private.request_handoff(p_conversation_id, p_turn->>'handoff');
  end if;
  return true;
end;
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.admin_create_booking(uuid,uuid,uuid,uuid,text)',
    'public.admin_change_booking(uuid,uuid,uuid,int,text,uuid,text)',
    'public.claim_coach_notification()',
    'public.finish_coach_notification(uuid,uuid,text,text)',
    'public.admin_retry_coach_notification(uuid,uuid,uuid)',
    'public.get_agent_context(uuid)',
    'public.try_confirm_draft(uuid,uuid,bigint)',
    'public.apply_agent_turn(uuid,uuid,bigint,jsonb)'] loop
    execute 'revoke all on function ' || f || ' from public, anon, authenticated';
    execute 'grant execute on function ' || f || ' to service_role';
  end loop;
end $$;
revoke all on function app_private.session_coaches(uuid), app_private.notify_coaches(uuid, text, uuid[]),
  app_private.create_trial_booking(uuid, uuid, uuid, uuid, text, uuid, uuid, text),
  app_private.change_trial_booking(uuid, uuid, int, text, uuid, text, uuid, text),
  app_private.require_admin(uuid, uuid), app_private.is_confirmation(text) from public, anon, authenticated;
notify pgrst, 'reload schema';
commit;
