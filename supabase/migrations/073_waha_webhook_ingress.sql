begin;

create table app_private.waha_connections (
  session_name text primary key check (btrim(session_name) <> ''),
  account_id uuid not null references public.accounts(id) on delete cascade,
  enabled boolean not null default false
);

create table app_private.waha_webhook_events (
  session_name text not null references app_private.waha_connections(session_name) on delete cascade,
  account_id uuid not null references public.accounts(id) on delete cascade,
  provider_message_id text not null,
  event_kind text not null,
  event_status text not null default '',
  payload jsonb not null,
  received_at timestamptz not null default clock_timestamp(),
  primary key (session_name, provider_message_id, event_kind, event_status)
);

alter table app_private.waha_connections enable row level security;
alter table app_private.waha_webhook_events enable row level security;
revoke all on app_private.waha_connections, app_private.waha_webhook_events from public, anon, authenticated;

create function public.record_waha_webhook_event(p_event jsonb)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  binding app_private.waha_connections%rowtype;
begin
  select * into binding from app_private.waha_connections
  where session_name = p_event->>'session' and enabled for share;
  if not found then return false; end if;

  insert into app_private.waha_webhook_events (
    session_name, account_id, provider_message_id, event_kind, event_status, payload
  ) values (
    binding.session_name, binding.account_id, p_event->>'providerMessageId',
    p_event->>'kind', coalesce(p_event->>'status', ''), p_event
  )
  on conflict do nothing;
  return true;
end;
$$;

revoke all on function public.record_waha_webhook_event(jsonb) from public, anon, authenticated;
grant execute on function public.record_waha_webhook_event(jsonb) to service_role;
notify pgrst, 'reload schema';

commit;
