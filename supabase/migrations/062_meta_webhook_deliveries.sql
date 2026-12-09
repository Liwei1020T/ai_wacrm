begin;

create table app_private.meta_webhook_deliveries (
  body_hash bytea primary key,
  body text not null,
  received_at timestamptz not null default clock_timestamp()
);

alter table app_private.meta_webhook_deliveries enable row level security;
revoke all on app_private.meta_webhook_deliveries from public, anon, authenticated;

create function public.record_meta_webhook_delivery(p_body text)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into app_private.meta_webhook_deliveries (body_hash, body)
  values (pg_catalog.sha256(pg_catalog.convert_to(p_body, 'UTF8')), p_body)
  on conflict (body_hash) do nothing;
$$;

revoke all on function public.record_meta_webhook_delivery(text) from public, anon, authenticated;
grant execute on function public.record_meta_webhook_delivery(text) to service_role;
notify pgrst, 'reload schema';

commit;
