begin;

alter table app_private.ai_reply_outbox add column receipt_waha_session text;
create index ai_reply_waha_receipt_idx
  on app_private.ai_reply_outbox (receipt_waha_session, provider_message_id)
  where receipt_waha_session is not null and status = 'SENT';

create function app_private.reconcile_waha_dispatch_receipts()
returns void
language sql
set search_path = ''
as $$
  with ready as (
    select reply.id,
      case when exists (
        select from app_private.waha_webhook_events event
        where event.session_name = reply.receipt_waha_session
          and event.account_id = reply.account_id
          and event.provider_message_id = reply.provider_message_id
          and event.event_kind = 'delivery' and event.event_status in ('DELIVERED', 'READ')
      ) then 'DELIVERED' else 'FAILED' end as status
    from app_private.ai_reply_outbox reply
    where reply.status = 'SENT' and reply.receipt_waha_session is not null
      and exists (
        select from app_private.waha_webhook_events event
        where event.session_name = reply.receipt_waha_session
          and event.account_id = reply.account_id
          and event.provider_message_id = reply.provider_message_id
          and event.event_kind = 'delivery' and event.event_status in ('DELIVERED', 'READ', 'FAILED')
      )
    order by reply.created_at, reply.id
    limit 50
    for update of reply skip locked
  )
  update app_private.ai_reply_outbox reply
  set status = ready.status
  from ready where reply.id = ready.id;
$$;

revoke all on function app_private.reconcile_waha_dispatch_receipts() from public, anon, authenticated;

drop function public.finish_ai_dispatch_work(uuid, uuid, text, text);
create function public.finish_ai_dispatch_work(
  p_id uuid, p_token uuid, p_status text, p_provider_message_id text,
  p_waha_session text default null
)
returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if not app_private.finish_ai_reply(p_id, p_token, p_status, p_provider_message_id) then
    return false;
  end if;
  if p_status = 'SENT' and p_waha_session is not null then
    update app_private.ai_reply_outbox set receipt_waha_session = p_waha_session where id = p_id;
  end if;
  return true;
end;
$$;

revoke all on function public.finish_ai_dispatch_work(uuid, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.finish_ai_dispatch_work(uuid, uuid, text, text, text) to service_role;
create or replace function public.claim_ai_dispatch_work()
returns table (
  id uuid, account_id uuid, conversation_id uuid, dispatch_token uuid, reply_text text,
  provider text, waha_session text, waha_chat_id text, meta_phone_number_id text
)
language plpgsql security definer set search_path = '' as $$
declare
  candidate_id uuid;
begin
  perform app_private.expire_ai_reply_dispatches();
  perform app_private.reconcile_waha_dispatch_receipts();
  select pending.id into candidate_id
  from app_private.ai_reply_outbox pending
  where pending.status = 'PENDING'
    and not exists (
      select from app_private.ai_reply_outbox active
      where active.conversation_id = pending.conversation_id and active.status = 'PROCESSING'
    )
  order by pending.created_at, pending.id limit 1;

  return query
    select r.id, r.account_id, r.conversation_id, r.dispatch_token, r.reply_text,
      case when w.contact_id is not null then
        case when binding.enabled and binding.account_id = r.account_id then 'WAHA' else null end
      when inbound.meta_phone_number_id is not null
        and (nullif(btrim(contact.phone), '') is not null or nullif(btrim(contact.wa_user_id), '') is not null)
        then 'META'
      end,
      case when binding.enabled and binding.account_id = r.account_id then w.session_name end,
      case when binding.enabled and binding.account_id = r.account_id then w.chat_id end,
      inbound.meta_phone_number_id
    from app_private.claim_ai_reply(candidate_id) r
    join public.conversations c on c.id = r.conversation_id and c.account_id = r.account_id
    join public.contacts contact on contact.id = c.contact_id and contact.account_id = r.account_id
    left join app_private.waha_contacts w on w.contact_id = c.contact_id
    left join app_private.waha_connections binding on binding.session_name = w.session_name
    left join lateral (
      select e.meta_phone_number_id
      from app_private.inbound_processing_events e
      where e.conversation_id = c.id and e.account_id = r.account_id
      order by e.received_at desc, e.message_id desc limit 1
    ) inbound on w.contact_id is null;
end;
$$;

notify pgrst, 'reload schema';
commit;
