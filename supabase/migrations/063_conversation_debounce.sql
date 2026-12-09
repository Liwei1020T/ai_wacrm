begin;

create table app_private.conversation_pending (
  conversation_id uuid primary key references public.conversations(id) on delete cascade,
  first_pending_at timestamptz not null,
  last_message_at timestamptz not null,
  next_run_at timestamptz not null,
  message_revision bigint not null check (message_revision > 0)
);

alter table app_private.conversation_pending enable row level security;
revoke all on app_private.conversation_pending from public, anon, authenticated;
create index on app_private.conversation_pending (next_run_at, conversation_id);

create function app_private.schedule_pending_conversation()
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
  set first_pending_at = least(pending.first_pending_at, excluded.first_pending_at),
      last_message_at = greatest(pending.last_message_at, excluded.last_message_at),
      next_run_at = least(
        greatest(pending.last_message_at, excluded.last_message_at) + interval '4 seconds',
        least(pending.first_pending_at, excluded.first_pending_at) + interval '12 seconds'
      ),
      message_revision = pending.message_revision + 1;
  return new;
end;
$$;

revoke all on function app_private.schedule_pending_conversation() from public, anon, authenticated;

-- The event is inserted by the existing message trigger under its definer role.
create trigger schedule_pending_conversation
after insert on app_private.inbound_processing_events
for each row execute function app_private.schedule_pending_conversation();

insert into app_private.conversation_pending
  (conversation_id, first_pending_at, last_message_at, next_run_at, message_revision)
select conversation_id, min(received_at), max(received_at),
       least(max(received_at) + interval '4 seconds', min(received_at) + interval '12 seconds'),
       count(*)
from app_private.inbound_processing_events
group by conversation_id;

commit;
