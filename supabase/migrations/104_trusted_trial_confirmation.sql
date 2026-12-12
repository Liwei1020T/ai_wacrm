begin;

-- Existing CRM messages are mutable legacy records and cannot establish new confirmation proof.
alter table app_private.inbound_processing_events
  add column confirmation_verified boolean not null default false;

create function app_private.capture_inbound_confirmation()
returns trigger language plpgsql set search_path = '' as $$
begin
  select coalesce(m.sender_type = 'customer' and m.content_type = 'text'
    and m.reply_to_message_id is null and app_private.is_confirmation(m.content_text), false)
    into new.confirmation_verified
  from public.messages m
  join public.conversations c on c.id = m.conversation_id
  where m.id = new.message_id and c.id = new.conversation_id and c.account_id = new.account_id;
  new.confirmation_verified := coalesce(new.confirmation_verified, false);
  return new;
end;
$$;
revoke all on function app_private.capture_inbound_confirmation() from public, anon, authenticated;
create trigger capture_inbound_confirmation before insert on app_private.inbound_processing_events
for each row execute function app_private.capture_inbound_confirmation();

drop policy messages_modify on public.messages;
create policy messages_modify on public.messages for all using (
  sender_type <> 'customer' and exists (
    select from public.conversations c where c.id = messages.conversation_id
      and public.is_account_member(c.account_id, 'agent')
  )
) with check (
  sender_type <> 'customer' and exists (
    select from public.conversations c where c.id = messages.conversation_id
      and public.is_account_member(c.account_id, 'agent')
  )
);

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
  if app_private.stage_ai_reply(p_conversation_id, p_lease_token, p_message_revision, draft.success_text) is null then
    raise exception 'Lease lost during confirmation';
  end if;
  return 'COMMITTED';
end;
$$;

commit;
