begin;

alter table app_private.conversation_pending
  add column attempt_count integer not null default 0 check (attempt_count between 0 and 5),
  add column dead_lettered_at timestamptz;

create function app_private.reset_completed_conversation_attempts()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.completed_revision > old.completed_revision then
    new.attempt_count := 0;
  end if;
  return new;
end;
$$;
revoke all on function app_private.reset_completed_conversation_attempts() from public, anon, authenticated;
create trigger reset_completed_conversation_attempts
before update of completed_revision on app_private.conversation_pending
for each row execute function app_private.reset_completed_conversation_attempts();

create or replace function app_private.claim_pending_conversation()
returns setof app_private.conversation_pending
language sql
set search_path = ''
as $$
  with exhausted as (
    select conversation_id from app_private.conversation_pending
    where attempt_count = 5 and dead_lettered_at is null
      and completed_revision < message_revision
      and (lease_until is null or lease_until <= statement_timestamp())
    order by next_run_at, conversation_id
    for update skip locked
    limit 50
  ), expired as (
    update app_private.conversation_pending pending
    set dead_lettered_at = statement_timestamp(), lease_token = null, lease_until = null
    from exhausted where pending.conversation_id = exhausted.conversation_id
  ), candidate as (
    select pending.conversation_id
    from app_private.conversation_pending pending
    join public.conversations conversation on conversation.id = pending.conversation_id
    where conversation.handling_mode = 'AI'
      and pending.completed_revision < pending.message_revision
      and pending.dead_lettered_at is null and pending.attempt_count < 5
      and pending.next_run_at <= statement_timestamp()
      and (pending.lease_until is null or pending.lease_until <= statement_timestamp())
    order by pending.next_run_at, pending.conversation_id
    for update of pending skip locked
    limit 1
  )
  update app_private.conversation_pending pending
  set lease_token = gen_random_uuid(),
      lease_until = statement_timestamp() + interval '60 seconds',
      attempt_count = pending.attempt_count + 1
  from candidate
  where pending.conversation_id = candidate.conversation_id
  returning pending.*;
$$;

create function app_private.fail_pending_conversation(
  p_conversation_id uuid, p_lease_token uuid, p_message_revision bigint
)
returns boolean
language sql
set search_path = ''
as $$
  with failed as (
    update app_private.conversation_pending
    set lease_token = null,
        lease_until = null,
        dead_lettered_at = case when attempt_count = 5 then statement_timestamp() end,
        next_run_at = greatest(next_run_at, statement_timestamp()
          + make_interval(secs => power(2, attempt_count)::double precision + random()))
    where conversation_id = p_conversation_id
      and lease_token = p_lease_token
      and lease_until > statement_timestamp()
      and message_revision = p_message_revision
    returning 1
  )
  select exists (select from failed);
$$;

revoke all on function app_private.fail_pending_conversation(uuid, uuid, bigint) from public, anon, authenticated;

commit;
