begin;

alter table app_private.conversation_pending
  add column completed_revision bigint not null default 0 check (completed_revision <= message_revision),
  add column lease_token uuid,
  add column lease_until timestamptz;

create function app_private.claim_pending_conversation()
returns setof app_private.conversation_pending
language sql
set search_path = ''
as $$
  with candidate as (
    select conversation_id
    from app_private.conversation_pending
    where completed_revision < message_revision
      and next_run_at <= statement_timestamp()
      and (lease_until is null or lease_until <= statement_timestamp())
    order by next_run_at, conversation_id
    for update skip locked
    limit 1
  )
  update app_private.conversation_pending pending
  set lease_token = gen_random_uuid(),
      lease_until = statement_timestamp() + interval '60 seconds'
  from candidate
  where pending.conversation_id = candidate.conversation_id
  returning pending.*;
$$;

create function app_private.finish_pending_conversation(
  p_conversation_id uuid, p_lease_token uuid, p_message_revision bigint
)
returns boolean
language sql
set search_path = ''
as $$
  with finished as (
    update app_private.conversation_pending
    set completed_revision = p_message_revision,
        lease_token = null,
        lease_until = null
    where conversation_id = p_conversation_id
      and lease_token = p_lease_token
      and lease_until > statement_timestamp()
      and message_revision = p_message_revision
    returning 1
  )
  select exists (select from finished);
$$;

revoke all on function app_private.claim_pending_conversation() from public, anon, authenticated;
revoke all on function app_private.finish_pending_conversation(uuid, uuid, bigint) from public, anon, authenticated;

create or replace function app_private.schedule_pending_conversation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  insert into app_private.conversation_pending as pending
    (conversation_id, first_pending_at, last_message_at, next_run_at, message_revision)
  values
    (new.conversation_id, new.received_at, new.received_at, new.received_at + interval '4 seconds', 1)
  on conflict (conversation_id) do update
  set first_pending_at = case when pending.completed_revision = pending.message_revision
        then excluded.first_pending_at else least(pending.first_pending_at, excluded.first_pending_at) end,
      last_message_at = greatest(pending.last_message_at, excluded.last_message_at),
      next_run_at = case when pending.completed_revision = pending.message_revision then excluded.next_run_at
        else least(
          greatest(pending.last_message_at, excluded.last_message_at) + interval '4 seconds',
          least(pending.first_pending_at, excluded.first_pending_at) + interval '12 seconds'
        ) end,
      message_revision = pending.message_revision + 1;
  return new;
end;
$$;

commit;
