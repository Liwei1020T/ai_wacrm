begin;

create or replace function app_private.is_confirmation(p_text text)
returns boolean language sql immutable set search_path = '' as $$
  with t as (
    select coalesce(p_text, '') as raw, regexp_replace(lower(coalesce(p_text, '')),
      '[[:space:][:punct:]。！，、～←-⇿⌀-⏿①-➿⤀-⥿⬀-⯿〰〽㊗㊙︎️‍\U0001F000-\U0001FAFF]+',
      '', 'g') as words
  )
  select raw !~ '[?？❓❔❌✖⛔👎🙅🚫🤔😕🙄🤷⁉]'
    and words !~ '^(对了|對了|我可以|我好)'
    and (words ~ '^(我|嗯)?(确认预约|確認預約|确认|確認|好的|好|可以|行|对|對|是的|没问题|沒問題|没错|沒錯|正确|正確)(的|了|啊|啦|哦|喔|呀|噢|咯)?(谢谢你|谢谢|謝謝|感谢)?$'
      or words ~ '^(iconfirm|yesconfirm|confirmed|confirm|okay|okey|okie|ok|yes|yeah|yea|yup|yep|sure|correct|alright|noproblem|can|yabetul|betul|boleh|sahkan|setuju|baik|yaa|ya)(lah|la)?(thankyou|thanks|tq|terimakasih|please|pls)?$'
      or (words = '' and raw ~ '[✅👌👍🙆]'))
  from t;
$$;

create function app_private.agrees_to(action text, body text)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(case action
    when 'CREATE' then app_private.is_confirmation(body)
    when 'CANCEL' then lower(btrim(body)) ~ '^(确认取消|確認取消|confirm cancel(lation)?|sahkan pembatalan)[.!。！]*$'
    when 'RESCHEDULE' then lower(btrim(body)) ~ '^(确认改期|確認改期|confirm reschedule|sahkan perubahan jadual)[.!。！]*$'
    else false end, false);
$$;
revoke all on function app_private.agrees_to(text,text) from public, anon, authenticated;

-- "好的" followed by a separate "谢谢" is still a yes: thanks sent right after a confirmation
-- of the current summary counts with it. Thanks on its own never confirms.
create or replace function app_private.capture_inbound_confirmation()
returns trigger language plpgsql set search_path = '' as $$
declare
  body text;
begin
  select m.content_text, coalesce(app_private.agrees_to(
    (select d.action_type from app_private.booking_drafts d where d.conversation_id = new.conversation_id
      and d.status = 'AWAITING_CONFIRMATION'), m.content_text), false)
    into body, new.confirmation_verified
  from public.messages m
  join public.conversations c on c.id = m.conversation_id
  where m.id = new.message_id and c.id = new.conversation_id and c.account_id = new.account_id
    and m.sender_type = 'customer' and m.content_type = 'text' and m.reply_to_message_id is null;
  new.confirmation_verified := coalesce(new.confirmation_verified, false);
  if not new.confirmation_verified and body !~ '[?？❓❔❌✖⛔👎🙅🚫🤔😕]' and regexp_replace(lower(coalesce(body, '')),
      '[[:space:][:punct:]。！，、～☀-➿️‍\U0001F000-\U0001FAFF]+', '', 'g')
      ~ '^(谢谢你|谢谢|謝謝|感谢|thankyou|thanks|tq|terimakasih)(啊|啦|哦|lah|la)?$' then
    new.confirmation_verified := coalesce((
      select e.confirmation_verified and e.received_at > o.sent_at
      from app_private.inbound_processing_events e
      join app_private.booking_drafts d on d.conversation_id = e.conversation_id and d.status = 'AWAITING_CONFIRMATION'
      join app_private.ai_reply_outbox o on o.id = d.confirmation_outbound_id
      where e.conversation_id = new.conversation_id
      order by e.received_at desc, e.message_id desc limit 1), false);
  end if;
  return new;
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
  failure_state text;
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

  select count(*), count(*) filter (where e.confirmation_verified), (array_agg(e.message_id order by e.received_at desc, e.message_id desc))[1]
  into total, confirming, confirmation
  from app_private.inbound_processing_events e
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
      perform 1 from public.students s where s.id = v_student and s.account_id = conversation.account_id
        and s.contact_id = conversation.contact_id and lower(btrim(s.name)) = lower(btrim(draft.fields->>'studentName'))
        and s.age = (draft.fields->>'studentAge')::int for update;
      if not found then raise exception 'STUDENT_CHANGED' using errcode = 'PT409'; end if;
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
  exception
    when sqlstate 'PT409' or sqlstate 'P0002' then
      get stacked diagnostics failure = message_text;
    -- Transient: keep the draft; the job is retried with backoff and dead-lettered after 5 tries.
    when transaction_rollback or lock_not_available or insufficient_resources or operator_intervention then
      raise;
    -- Anything else (bad draft fields, a constraint) will fail the same way again: stop and tell staff.
    when others then
      get stacked diagnostics failure_state = returned_sqlstate;
      failure := 'BOOKING_FAILED';
  end;

  if failure is not null then
    update app_private.booking_drafts set status = 'EXPIRED' where id = draft.id;
    -- The session closed between the summary and the "yes": nothing changed, the parent picks again.
    if failure = 'SESSION_UNAVAILABLE' then
      if app_private.stage_ai_reply(p_conversation_id, p_lease_token, p_message_revision,
          app_private.session_unavailable_notice((select m.language from app_private.customer_memories m
            where m.contact_id = conversation.contact_id))) is null then
        raise exception 'Lease lost during confirmation';
      end if;
      return 'REJECTED:SESSION_UNAVAILABLE';
    end if;
    if failure = 'RESULT_PENDING' then
      perform app_private.raise_action(conversation.account_id, 'RESULT_PENDING', conversation.id,
        'A past trial has no result. Record it before booking again.');
    elsif failure = 'BOOKING_FAILED' then
      perform app_private.raise_action(conversation.account_id, 'BOOKING_FAILED', conversation.id,
        'The parent confirmed but the booking could not be saved (' || failure_state || '). Book it by hand.');
    end if;
    -- Every other refusal (already booked, booking changed or closed, unknown student) needs staff.
    perform app_private.request_handoff(p_conversation_id, failure);
    return 'HANDOFF';
  end if;

  update app_private.booking_drafts set status = 'COMMITTED', confirmation_inbound_message_id = confirmation,
    booking_id = v_booking where id = draft.id;
  if app_private.stage_ai_reply(p_conversation_id, p_lease_token, p_message_revision, (select 'Ref: ' || b.reference || E'\n' || draft.success_text
      from public.trial_bookings b where b.id = v_booking and b.account_id = conversation.account_id)) is null then
    raise exception 'Lease lost during confirmation';
  end if;
  return 'COMMITTED';
end;
$$;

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
  if made = 0 and names is not null then
    perform app_private.raise_action(info.account_id, 'COACH_NOTICE_SETUP', p_booking, info.reference);
  elsif made = 0 and p_event in ('TRIAL_CREATED', 'TRIAL_RESCHEDULED') then
    perform app_private.raise_action(info.account_id, 'COACH_UNASSIGNED', p_booking, info.reference);
  end if;
end;
$$;

create or replace function public.trial_workbench(p_account_id uuid, p_category text, p_page int)
returns table (
  id text, category text, kind text, detail text, happened_at timestamptz,
  booking_id uuid, reference text, student text, conversation_id uuid,
  resolved_at timestamptz, resolved_by text, action_id uuid, outcome text, note text
)
language sql stable security definer set search_path = '' as $$
  with action_tasks as (
    select a.id::text as id, case
        when a.kind = 'COACH_NOTICE_SETUP' then 'delivery'
        when a.kind = 'COACH_UNASSIGNED' then 'coach'
        when a.kind = 'TRIAL_REMINDER_MANUAL' then 'reminder'
        when a.kind like 'NOTIFICATION_%' or a.kind like 'REPLY_%' then 'delivery'
        else 'other'
      end as category, a.kind, a.detail, a.created_at, a.resolved_at, a.resolved_by, a.id as action_id,
      coalesce(n.booking_id, tr.booking_id, b.id) as booking_id,
      coalesce(o.conversation_id, c.id) as conversation_id
    from public.action_items a
    left join public.coach_notifications n
      on a.kind like 'NOTIFICATION_%' and n.id = a.ref_id and n.account_id = a.account_id
    left join app_private.ai_reply_outbox o
      on a.kind like 'REPLY_%' and o.id = a.ref_id and o.account_id = a.account_id
    left join app_private.trial_reminders tr on tr.outbox_id = o.id
    left join public.trial_bookings b
      on a.kind in ('COACH_NOTICE_SETUP', 'COACH_UNASSIGNED', 'TRIAL_REMINDER_MANUAL') and b.id = a.ref_id and b.account_id = a.account_id
    left join public.conversations c
      on a.kind in ('HANDOFF', 'BOOKING_FAILED', 'RESULT_PENDING') and c.id = a.ref_id and c.account_id = a.account_id
    where a.account_id = p_account_id
      and (a.resolved_at is not null or a.kind not in ('COACH_UNASSIGNED', 'TRIAL_REMINDER_MANUAL') or b.status = 'CONFIRMED')
  ), tasks as (
    select t.*, latest.outcome, latest.note
    from action_tasks t
    left join lateral (
      select u.outcome, u.note
      from app_private.trial_task_updates u
      where u.action_id = t.action_id
        and (t.resolved_at is null or u.created_at = t.resolved_at)
      order by u.id desc limit 1
    ) latest on true
    union all
    select 'task-update:' || u.id, t.category, t.kind, t.detail, u.created_at,
      u.created_at, u.actor_id, t.action_id, t.booking_id, t.conversation_id, u.outcome, u.note
    from app_private.trial_task_updates u
    join action_tasks t on t.action_id = u.action_id
    where p_category = 'history' and u.outcome = 'FOLLOW_UP'
    union all
    select 'attendance:' || b.id, 'attendance', 'ATTENDANCE_PENDING', '', cs.end_at,
      null, null, null, b.id, b.conversation_id, null, null
    from public.trial_bookings b
    join public.class_sessions cs on cs.id = b.session_id and cs.account_id = b.account_id
    where b.account_id = p_account_id and b.status = 'CONFIRMED'
      and cs.status = 'SCHEDULED' and cs.end_at <= statement_timestamp()
    union all
    select 'attendance-history:' || h.id, 'attendance', h.action, coalesce(h.reason, ''),
      h.created_at, h.created_at, h.actor_id, null, h.booking_id, null, null, null
    from public.booking_history h
    where h.account_id = p_account_id and h.action in ('COMPLETE', 'NO_SHOW')
  )
  select t.id, t.category, t.kind, t.detail, t.created_at, b.id, b.reference, s.name,
    coalesce(t.conversation_id, b.conversation_id, recent.id),
    t.resolved_at, coalesce(nullif(actor.full_name, ''), case when t.resolved_by is not null then 'Staff member' end), t.action_id, t.outcome, t.note
  from tasks t
  left join public.trial_bookings b on b.id = t.booking_id and b.account_id = p_account_id
  left join public.students s on s.id = b.student_id and s.account_id = b.account_id
  left join public.profiles actor on actor.user_id = t.resolved_by and actor.account_id = p_account_id
  left join lateral (
    select c.id from public.conversations c
    where c.account_id = p_account_id and c.contact_id = s.contact_id
    order by c.last_message_at desc nulls last, c.id limit 1
  ) recent on t.conversation_id is null and b.conversation_id is null
  where case when p_category = 'history' then t.resolved_at is not null
    else t.resolved_at is null and (p_category = 'all' or p_category = t.category) end
  order by coalesce(t.resolved_at, t.created_at) desc, t.id desc
  limit 26 offset (greatest(p_page, 0)::bigint * 25);
$$;

alter table public.ai_test_questions add column simulate_booking boolean not null default false;
alter table public.ai_test_questions add column test_history jsonb not null default '[]'
  check (jsonb_typeof(test_history) = 'array' and jsonb_array_length(test_history) <= 10);
alter table public.business_settings add column edit_version bigint not null default 0;
notify pgrst, 'reload schema';
commit;
