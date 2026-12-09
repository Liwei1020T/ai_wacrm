begin;

create schema if not exists app_private;

create table app_private.inbound_processing_events (
  message_id uuid primary key references public.messages(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  account_id uuid not null references public.accounts(id) on delete cascade,
  received_at timestamptz not null default clock_timestamp()
);

alter table app_private.inbound_processing_events enable row level security;
revoke all on app_private.inbound_processing_events from public, anon, authenticated;

create function app_private.record_inbound_processing_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into app_private.inbound_processing_events (message_id, conversation_id, account_id)
  values (
    new.id,
    new.conversation_id,
    (select account_id from public.conversations where id = new.conversation_id)
  );
  return new;
end;
$$;

revoke all on function app_private.record_inbound_processing_event() from public, anon, authenticated;

-- The upstream webhook inserts with the server-only service role.
create trigger record_inbound_processing_event
after insert on public.messages
for each row
when (
  new.sender_type = 'customer'
  and new.message_id is not null
  and current_user = 'service_role'
)
execute function app_private.record_inbound_processing_event();

commit;
