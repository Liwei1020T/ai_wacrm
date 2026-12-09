begin;

alter table public.conversations
  add column handling_mode text not null default 'HUMAN' check (handling_mode in ('AI', 'HUMAN')),
  add column ownership_version bigint not null default 0;

create function app_private.fence_conversation_ownership()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.handling_mode <> 'HUMAN' or new.ownership_version <> 0 then
      raise exception 'Conversation ownership starts in HUMAN mode' using errcode = '42501';
    end if;
    return new;
  end if;

  if new.handling_mode is not distinct from old.handling_mode
    and new.ownership_version is not distinct from old.ownership_version then
    return new;
  end if;

  if current_setting('role') not in ('service_role', 'postgres')
    and not (current_setting('role') = 'none' and session_user = 'postgres') then
    raise exception 'Conversation ownership requires a server command' using errcode = '42501';
  end if;

  new.ownership_version := old.ownership_version + 1;
  update app_private.conversation_pending
  set lease_token = null, lease_until = null
  where conversation_id = old.id;
  return new;
end;
$$;

revoke all on function app_private.fence_conversation_ownership() from public, anon, authenticated;

create trigger fence_conversation_ownership
before insert or update of handling_mode, ownership_version on public.conversations
for each row
execute function app_private.fence_conversation_ownership();

create or replace function app_private.claim_pending_conversation()
returns setof app_private.conversation_pending
language sql
set search_path = ''
as $$
  with candidate as (
    select pending.conversation_id
    from app_private.conversation_pending pending
    join public.conversations conversation on conversation.id = pending.conversation_id
    where conversation.handling_mode = 'AI'
      and pending.completed_revision < pending.message_revision
      and pending.next_run_at <= statement_timestamp()
      and (pending.lease_until is null or pending.lease_until <= statement_timestamp())
    order by pending.next_run_at, pending.conversation_id
    for update of pending skip locked
    limit 1
  )
  update app_private.conversation_pending pending
  set lease_token = gen_random_uuid(),
      lease_until = statement_timestamp() + interval '60 seconds'
  from candidate
  where pending.conversation_id = candidate.conversation_id
  returning pending.*;
$$;

create or replace function app_private.finish_pending_conversation(
  p_conversation_id uuid, p_lease_token uuid, p_message_revision bigint
)
returns boolean
language sql
set search_path = ''
as $$
  with owned as (
    select id from public.conversations
    where id = p_conversation_id and handling_mode = 'AI'
    for update
  ), finished as (
    update app_private.conversation_pending pending
    set completed_revision = p_message_revision,
        lease_token = null,
        lease_until = null
    from owned
    where pending.conversation_id = owned.id
      and pending.lease_token = p_lease_token
      and pending.lease_until > statement_timestamp()
      and pending.message_revision = p_message_revision
    returning 1
  )
  select exists (select from finished);
$$;

commit;
