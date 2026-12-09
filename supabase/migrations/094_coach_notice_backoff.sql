-- Coach notices: a failed send waits 1 minute, then 4, instead of retrying at once (review follow-up).
begin;

alter table public.coach_notifications add column if not exists next_attempt_at timestamptz not null default now();

create or replace function public.claim_coach_notification()
returns table(id uuid, account_id uuid, dispatch_token uuid, body text, params jsonb, phone text, chat_id text,
  provider text, waha_session text, meta_phone_number_id text, template_name text, template_language text)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  expired record;
  candidate public.coach_notifications%rowtype;
begin
  for expired in
    update public.coach_notifications n set status = 'UNKNOWN', dispatch_token = null
    where n.status = 'PROCESSING' and n.dispatch_until <= now() returning n.id, n.account_id, n.booking_id
  loop
    perform app_private.raise_action(expired.account_id, 'NOTIFICATION_UNKNOWN', expired.id, expired.booking_id::text);
  end loop;

  select * into candidate from public.coach_notifications n where n.status = 'PENDING' and n.next_attempt_at <= now()
  order by n.created_at, n.id for update skip locked limit 1;
  if not found then return; end if;
  update public.coach_notifications n
  set status = 'PROCESSING', attempts = n.attempts + 1, dispatch_token = gen_random_uuid(),
      dispatch_until = now() + interval '60 seconds'
  where n.id = candidate.id returning n.* into candidate;

  -- A group notice needs a WAHA session (the Cloud API cannot post to groups); a null provider fails it.
  return query
  select candidate.id, candidate.account_id, candidate.dispatch_token, candidate.body, candidate.params, c.phone,
    case when candidate.coach_id is null then s.coach_group_chat_id
      when c.phone is not null then regexp_replace(c.phone, '\D', '', 'g') || '@c.us' end,
    case when candidate.coach_id is null then (case when s.coach_group_chat_id is not null and w.session_name is not null then 'WAHA' end)
      when not (c.active and c.notify_opt_in) then null
      when w.session_name is not null then 'WAHA'
      when s.coach_template_name is not null and m.phone_number_id is not null then 'META' end,
    w.session_name, m.phone_number_id, s.coach_template_name, s.coach_template_language
  from (select candidate.account_id as account_id) a
  left join public.coaches c on c.id = candidate.coach_id
  left join public.business_settings s on s.account_id = a.account_id
  left join public.whatsapp_config m on m.account_id = a.account_id
  left join lateral (
    select x.session_name from app_private.waha_connections x
    where x.account_id = a.account_id and x.enabled and x.purpose in ('COACH_NOTIFICATION', 'BOTH')
    order by x.session_name limit 1
  ) w on true
  limit 1;
end;
$$;

create or replace function public.finish_coach_notification(p_id uuid, p_token uuid, p_status text, p_provider_message_id text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  n public.coach_notifications%rowtype;
begin
  if p_status not in ('SENT', 'FAILED', 'UNKNOWN') then return false; end if;
  update public.coach_notifications
  set status = case when p_status = 'FAILED' and attempts < 3 then 'PENDING' else p_status end,
      next_attempt_at = case when p_status = 'FAILED' and attempts < 3
        then now() + interval '1 minute' * power(4, attempts - 1) else now() end, -- a final outcome leaves admin retry immediate
      provider_message_id = p_provider_message_id, dispatch_token = null, dispatch_until = null
  where id = p_id and status = 'PROCESSING' and dispatch_token = p_token
  returning * into n;
  if not found then return false; end if;
  if n.status in ('FAILED', 'UNKNOWN') then
    perform app_private.raise_action(n.account_id, 'NOTIFICATION_' || n.status, n.id, n.booking_id::text);
  end if;
  return true;
end;
$$;

commit;
