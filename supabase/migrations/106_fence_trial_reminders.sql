begin;

alter table app_private.trial_reminders
  add column booking_revision int,
  add column session_revision int;

-- Old queued text has no booking or session version. Keep the task visible to staff
-- while the new claim guard prevents the old text from being sent.
insert into public.action_items(account_id, kind, ref_id, detail)
select b.account_id, 'TRIAL_REMINDER_MANUAL', b.id, 'Verify the current trial before sending its reminder.'
from app_private.trial_reminders r
join app_private.ai_reply_outbox o on o.id = r.outbox_id
join public.trial_bookings b on b.id = r.booking_id and b.session_id = r.session_id
join public.class_sessions cs on cs.id = r.session_id and cs.account_id = b.account_id
where o.status in ('PENDING', 'PROCESSING') and b.status = 'CONFIRMED'
  and cs.status = 'SCHEDULED' and cs.start_at > statement_timestamp()
on conflict (account_id, kind, ref_id) where resolved_at is null do nothing;

create function app_private.snapshot_trial_reminder()
returns trigger language plpgsql set search_path = '' as $$
begin
  select b.revision, cs.revision into new.booking_revision, new.session_revision
  from public.trial_bookings b
  join public.class_sessions cs on cs.id = b.session_id and cs.account_id = b.account_id
  where b.id = new.booking_id and cs.id = new.session_id;
  return new;
end;
$$;
revoke all on function app_private.snapshot_trial_reminder() from public, anon, authenticated;
create trigger snapshot_trial_reminder before insert on app_private.trial_reminders
for each row execute function app_private.snapshot_trial_reminder();

create function app_private.trial_reminder_current(p_outbox_id uuid, p_now timestamptz default statement_timestamp())
returns boolean language sql stable set search_path = '' as $$
  select exists (
    select from app_private.trial_reminders r
    join public.trial_bookings b on b.id = r.booking_id and b.session_id = r.session_id
    join public.class_sessions cs on cs.id = r.session_id and cs.account_id = b.account_id
    join app_private.ai_reply_outbox o on o.id = r.outbox_id and o.account_id = b.account_id
    where r.outbox_id = p_outbox_id and b.status = 'CONFIRMED' and cs.status = 'SCHEDULED'
      and b.revision = r.booking_revision and cs.revision = r.session_revision
      and cs.local_date = (p_now at time zone 'Asia/Kuala_Lumpur')::date + 1
      and cs.start_at > p_now
  );
$$;
revoke all on function app_private.trial_reminder_current(uuid, timestamptz) from public, anon, authenticated;
create unique index trial_reminder_outbox_idx on app_private.trial_reminders(outbox_id)
  where outbox_id is not null;

create or replace function app_private.claim_ai_reply(p_id uuid)
returns setof app_private.ai_reply_outbox
language plpgsql set search_path = '' as $$
declare
  reply app_private.ai_reply_outbox%rowtype;
  conversation public.conversations%rowtype;
  current_revision bigint;
begin
  select * into reply from app_private.ai_reply_outbox where id = p_id and status = 'PENDING';
  if not found then return; end if;
  select * into conversation from public.conversations where id = reply.conversation_id for update;
  select message_revision into current_revision from app_private.conversation_pending
  where conversation_id = reply.conversation_id for update;

  if conversation.ownership_version is distinct from reply.ownership_version
    or (reply.kind = 'TRIAL_REMINDER' and not app_private.trial_reminder_current(reply.id))
    or (reply.kind = 'REPLY' and (conversation.handling_mode is distinct from 'AI'
      or current_revision is distinct from reply.message_revision)) then
    update app_private.ai_reply_outbox set status = 'SKIPPED' where id = p_id and status = 'PENDING';
    return;
  end if;
  if exists (select from app_private.ai_reply_outbox
             where conversation_id = reply.conversation_id and status = 'PROCESSING') then
    return;
  end if;
  return query
  update app_private.ai_reply_outbox
  set status = 'PROCESSING', dispatch_token = gen_random_uuid(),
      dispatch_until = statement_timestamp() + interval '60 seconds'
  where id = p_id and status = 'PENDING'
  returning *;
end;
$$;

create or replace function public.ai_reply_still_wanted(p_id uuid, p_token uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare wanted boolean;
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

  if wanted is false then
    update app_private.ai_reply_outbox
    set status = 'SKIPPED', dispatch_token = null, dispatch_until = null
    where id = p_id and dispatch_token = p_token and status = 'PROCESSING';
  end if;
  return coalesce(wanted, false);
end;
$$;

notify pgrst, 'reload schema';
commit;
