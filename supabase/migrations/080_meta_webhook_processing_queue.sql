begin;

-- Earlier deliveries have no recorded outcome. Avoid replaying them automatically.
alter table app_private.meta_webhook_deliveries
  add column processing_state text not null default 'LEGACY'
    check (processing_state in ('LEGACY', 'PENDING', 'PROCESSING', 'DONE', 'DEAD')),
  add column attempts integer not null default 0,
  add column next_attempt_at timestamptz not null default statement_timestamp(),
  add column lease_token uuid,
  add column lease_until timestamptz;
alter table app_private.meta_webhook_deliveries alter column processing_state set default 'PENDING';
create index meta_webhook_due_idx
  on app_private.meta_webhook_deliveries(next_attempt_at, received_at)
  where processing_state in ('PENDING', 'PROCESSING');

create function public.claim_meta_webhook_delivery(p_body_hash text default null)
returns table (body_hash text, body text, lease_token uuid)
language plpgsql security definer set search_path = ''
as $$
begin
  with expired as (
    select d.body_hash from app_private.meta_webhook_deliveries d
    where d.processing_state = 'PROCESSING' and d.lease_until <= statement_timestamp()
      and d.attempts >= 5
    order by d.lease_until limit 50 for update skip locked
  )
  update app_private.meta_webhook_deliveries d
  set processing_state = 'DEAD', lease_token = null, lease_until = null
  from expired where d.body_hash = expired.body_hash;

  return query
  with candidate as (
    select d.body_hash from app_private.meta_webhook_deliveries d
    where d.processing_state in ('PENDING', 'PROCESSING')
      and d.next_attempt_at <= statement_timestamp() and d.attempts < 5
      and (d.processing_state = 'PENDING' or d.lease_until <= statement_timestamp())
      and (p_body_hash is null or d.body_hash = decode(p_body_hash, 'hex'))
    order by d.next_attempt_at, d.received_at, d.body_hash limit 1 for update skip locked
  )
  update app_private.meta_webhook_deliveries d
  set processing_state = 'PROCESSING', attempts = d.attempts + 1,
      lease_token = gen_random_uuid(), lease_until = statement_timestamp() + interval '5 minutes'
  from candidate where d.body_hash = candidate.body_hash
  returning encode(d.body_hash, 'hex'), d.body, d.lease_token;
end;
$$;

create function public.finish_meta_webhook_delivery(p_body_hash text, p_lease_token uuid, p_succeeded boolean)
returns boolean
language sql security definer set search_path = ''
as $$
  with finished as (
    update app_private.meta_webhook_deliveries d
    set processing_state = case when p_succeeded then 'DONE' when d.attempts >= 5 then 'DEAD' else 'PENDING' end,
        next_attempt_at = statement_timestamp() + make_interval(secs => 5 * power(2, d.attempts - 1)),
        lease_token = null, lease_until = null
    where d.body_hash = decode(p_body_hash, 'hex') and d.processing_state = 'PROCESSING'
      and d.lease_token = p_lease_token and d.lease_until > statement_timestamp()
    returning 1
  )
  select exists (select from finished);
$$;

revoke all on function public.claim_meta_webhook_delivery(text) from public, anon, authenticated;
revoke all on function public.finish_meta_webhook_delivery(text, uuid, boolean) from public, anon, authenticated;
grant execute on function public.claim_meta_webhook_delivery(text) to service_role;
grant execute on function public.finish_meta_webhook_delivery(text, uuid, boolean) to service_role;
notify pgrst, 'reload schema';
commit;
