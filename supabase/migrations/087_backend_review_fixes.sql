-- Fixes from the 9 December 2026 backend review.
begin;

create or replace function public.record_waha_webhook_event(p_event jsonb)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  binding app_private.waha_connections%rowtype;
  owner_id uuid;
  crm_contact_id uuid;
  crm_conversation_id uuid;
  crm_message_id uuid;
begin
  select * into binding from app_private.waha_connections
  where session_name = p_event->>'session' and enabled for update;
  if not found then return false; end if;

  insert into app_private.waha_webhook_events (
    session_name, account_id, provider_message_id, event_kind, event_status, payload
  ) values (
    binding.session_name, binding.account_id, p_event->>'providerMessageId',
    p_event->>'kind', coalesce(p_event->>'status', ''), p_event
  )
  on conflict do nothing;
  if not found or p_event->>'kind' <> 'inbound' then return true; end if;

  select a.owner_user_id into strict owner_id from public.accounts a where a.id = binding.account_id;
  select w.contact_id into crm_contact_id from app_private.waha_contacts w
  join public.contacts c on c.id = w.contact_id and c.account_id = binding.account_id
  where w.session_name = binding.session_name and w.chat_id = p_event->>'chatId';
  if not found then
    insert into public.contacts(user_id, account_id, phone)
    values (owner_id, binding.account_id, '') returning id into crm_contact_id;
    insert into app_private.waha_contacts(session_name, chat_id, contact_id)
    values (binding.session_name, p_event->>'chatId', crm_contact_id);
  end if;

  insert into public.conversations(user_id, account_id, contact_id)
  values (owner_id, binding.account_id, crm_contact_id) on conflict (account_id, contact_id) do nothing;
  select id into strict crm_conversation_id from public.conversations
  where account_id = binding.account_id and contact_id = crm_contact_id;
  -- Lock the conversation before the pending row (taken by the inbound trigger), like the worker does.
  perform 1 from public.conversations where id = crm_conversation_id for update;

  insert into public.messages(conversation_id, sender_type, content_type, content_text, message_id, status, created_at)
  values (crm_conversation_id, 'customer', 'text', p_event->>'text', p_event->>'providerMessageId',
          'delivered', to_timestamp((p_event->>'timestamp')::double precision))
  on conflict (conversation_id, message_id) do nothing
  returning id into crm_message_id;

  if crm_message_id is not null then
    insert into app_private.inbound_processing_events(message_id, conversation_id, account_id)
    values (crm_message_id, crm_conversation_id, binding.account_id) on conflict (message_id) do nothing;
    perform public.bump_conversation_on_inbound(crm_conversation_id, p_event->>'text');
    update public.conversations set status = 'open' where id = crm_conversation_id and status = 'closed';
  end if;
  return true;
end;
$$;


create or replace function app_private.create_trial_booking(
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
  -- A started trial with no result must be closed by an admin before another booking (SPEC 8.2).
  if exists (select from public.trial_bookings b join public.class_sessions s on s.id = b.session_id
      where b.student_id = p_student and b.status = 'CONFIRMED' and s.start_at <= clock_timestamp()) then
    raise exception 'RESULT_PENDING' using errcode = 'PT409';
  end if;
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


create or replace function public.try_confirm_draft(p_conversation_id uuid, p_lease_token uuid, p_message_revision bigint)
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
    if failure = 'RESULT_PENDING' then
      perform app_private.raise_action(conversation.account_id, 'RESULT_PENDING', conversation.id,
        'A past trial has no result. Record it before booking again.');
    end if;
    if failure in ('ALREADY_ENROLLED', 'NO_SHOW_REVIEW', 'DUPLICATE_IDENTITY', 'CLASS_STARTED', 'TRIAL_USED', 'RESULT_PENDING') then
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


create or replace function public.admin_change_booking(
  p_account_id uuid, p_actor_id uuid, p_booking_id uuid, p_expected_revision int,
  p_action text, p_session_id uuid, p_reason text
)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app_private.require_admin(p_account_id, p_actor_id);
  -- Every admin change is audited; a cancel without a reason could reopen the free trial.
  if nullif(btrim(p_reason), '') is null then raise exception 'REASON_REQUIRED' using errcode = '22023'; end if;
  perform app_private.change_trial_booking(
    p_account_id, p_booking_id, p_expected_revision, p_action, p_session_id, 'ADMIN', p_actor_id, p_reason);
end;
$$;


create or replace function app_private.flag_booked_session_change()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (new.start_at, new.end_at, new.venue_id, new.status, new.class_type_id)
     is distinct from (old.start_at, old.end_at, old.venue_id, old.status, old.class_type_id) then
    new.revision := old.revision + 1;
    -- A summary quoting the old time or place can no longer be confirmed; the agent re-proposes.
    update app_private.booking_drafts set status = 'EXPIRED'
    where status in ('COLLECTING', 'AWAITING_CONFIRMATION') and fields->>'sessionId' = new.id::text;
    if exists (select from public.trial_bookings where session_id = new.id and status = 'CONFIRMED') then
      perform app_private.raise_action(new.account_id, 'SESSION_CHANGED', new.id,
        coalesce(new.exception_reason, 'Booked session changed; contact the families'));
    end if;
  end if;
  return new;
end;
$$;


create or replace function app_private.notify_assignment_change()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  a public.coach_assignments%rowtype := coalesce(new, old);
  booking record;
begin
  if not a.notify then return null; end if;
  for booking in
    select b.id from public.trial_bookings b join public.class_sessions s on s.id = b.session_id
    where b.status = 'CONFIRMED' and s.start_at > now() and (s.id = a.session_id or s.schedule_id = a.schedule_id)
  loop
    perform app_private.notify_coaches(booking.id, 'TRIAL_ASSIGNMENT_CHANGED', array[a.coach_id]);
    -- Only a coach who will actually be told closes the "no coach" alert.
    update public.action_items set resolved_at = now()
    where kind = 'COACH_UNASSIGNED' and ref_id = booking.id and resolved_at is null and tg_op = 'INSERT'
      and exists (select from public.coach_notifications n where n.booking_id = booking.id
        and n.coach_id = a.coach_id and n.event = 'TRIAL_ASSIGNMENT_CHANGED');
  end loop;
  return null;
end;
$$;


create or replace function public.admin_retry_coach_notification(p_account_id uuid, p_actor_id uuid, p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app_private.require_admin(p_account_id, p_actor_id);
  update public.coach_notifications set status = 'PENDING', attempts = 0, provider_message_id = null
  where id = p_id and account_id = p_account_id and status in ('FAILED', 'UNKNOWN')
    -- A notice about an older version of the booking would tell the coach the wrong class.
    and booking_revision = (select b.revision from public.trial_bookings b where b.id = booking_id);
  if not found then raise exception 'NOT_RETRYABLE' using errcode = 'PT409'; end if;
  update public.action_items set resolved_at = now(), resolved_by = p_actor_id
  where ref_id = p_id and kind like 'NOTIFICATION_%' and resolved_at is null;
end;
$$;


-- An expired dispatch may have been delivered; tell an admin instead of failing quietly.
create or replace function app_private.expire_ai_reply_dispatches()
returns void language sql set search_path = '' as $$
  with expired as (
    select id from app_private.ai_reply_outbox
    where status = 'PROCESSING' and dispatch_until <= statement_timestamp()
    order by dispatch_until, id
    for update skip locked
    limit 50
  ), updated as (
    update app_private.ai_reply_outbox reply
    set status = 'UNKNOWN', dispatch_token = null, dispatch_until = null
    from expired where reply.id = expired.id
    returning reply.id, reply.account_id, reply.conversation_id
  )
  insert into public.action_items(account_id, kind, ref_id, detail)
  select account_id, 'REPLY_UNKNOWN', id, conversation_id::text from updated
  on conflict (account_id, kind, ref_id) where resolved_at is null do nothing;
$$;

-- Checked right before a paced WAHA send: the owner may have taken over while "typing".
create function public.ai_reply_still_wanted(p_id uuid, p_token uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select from app_private.ai_reply_outbox o
    join public.conversations c on c.id = o.conversation_id
    left join app_private.conversation_pending p on p.conversation_id = o.conversation_id
    where o.id = p_id and o.dispatch_token = p_token and o.status = 'PROCESSING'
      and o.dispatch_until > statement_timestamp()
      and c.ownership_version is not distinct from o.ownership_version
      and (o.kind <> 'REPLY' or (c.handling_mode = 'AI' and p.message_revision is not distinct from o.message_revision))
  );
$$;
revoke all on function public.ai_reply_still_wanted(uuid, uuid) from public, anon, authenticated;
grant execute on function public.ai_reply_still_wanted(uuid, uuid) to service_role;

-- Queue polls and per-student checks.
create index ai_reply_outbox_pending_idx on app_private.ai_reply_outbox(created_at, id) where status = 'PENDING';
create index ai_reply_outbox_processing_idx on app_private.ai_reply_outbox(dispatch_until) where status = 'PROCESSING';
create index coach_notifications_open_idx on public.coach_notifications(created_at) where status in ('PENDING', 'PROCESSING');
create index trial_bookings_student_idx on public.trial_bookings(student_id, status);
create index booking_history_booking_idx on public.booking_history(booking_id);

commit;
