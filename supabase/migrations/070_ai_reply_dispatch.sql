begin;

alter table app_private.ai_reply_outbox
  add column dispatch_token uuid,
  add column dispatch_until timestamptz,
  add column provider_message_id text;

create unique index ai_reply_outbox_one_dispatch
on app_private.ai_reply_outbox (conversation_id) where status = 'PROCESSING';

create function app_private.claim_ai_reply(p_id uuid)
returns setof app_private.ai_reply_outbox
language plpgsql
set search_path = ''
as $$
declare
  reply app_private.ai_reply_outbox%rowtype;
  conversation public.conversations%rowtype;
  current_revision bigint;
begin
  select * into reply from app_private.ai_reply_outbox
  where id = p_id and status = 'PENDING';
  if not found then return; end if;

  select * into conversation from public.conversations
  where id = reply.conversation_id for update;
  select message_revision into current_revision from app_private.conversation_pending
  where conversation_id = reply.conversation_id for update;

  if conversation.handling_mode is distinct from 'AI'
    or conversation.ownership_version is distinct from reply.ownership_version
    or current_revision is distinct from reply.message_revision then
    update app_private.ai_reply_outbox set status = 'SKIPPED'
    where id = p_id and status = 'PENDING';
    return;
  end if;

  if exists (select from app_private.ai_reply_outbox
             where conversation_id = reply.conversation_id and status = 'PROCESSING') then
    return;
  end if;

  return query
  update app_private.ai_reply_outbox
  set status = 'PROCESSING', dispatch_token = gen_random_uuid(),
      dispatch_until = statement_timestamp() + interval '60 seconds'
  where id = p_id and status = 'PENDING'
  returning *;
end;
$$;

create function app_private.finish_ai_reply(
  p_id uuid, p_token uuid, p_status text, p_provider_message_id text
)
returns boolean
language sql
set search_path = ''
as $$
  with finished as (
    update app_private.ai_reply_outbox
    set status = p_status, provider_message_id = p_provider_message_id,
        dispatch_token = null, dispatch_until = null
    where id = p_id and status = 'PROCESSING' and dispatch_token = p_token
      and dispatch_until > statement_timestamp()
      and p_status in ('SENT', 'FAILED', 'UNKNOWN')
      and (p_status <> 'SENT' or nullif(btrim(p_provider_message_id), '') is not null)
    returning 1
  )
  select exists (select from finished);
$$;

create function app_private.expire_ai_reply_dispatches()
returns void
language sql
set search_path = ''
as $$
  with expired as (
    select id from app_private.ai_reply_outbox
    where status = 'PROCESSING' and dispatch_until <= statement_timestamp()
    order by dispatch_until, id
    for update skip locked
    limit 50
  )
  update app_private.ai_reply_outbox reply
  set status = 'UNKNOWN', dispatch_token = null, dispatch_until = null
  from expired where reply.id = expired.id;
$$;

revoke all on function app_private.claim_ai_reply(uuid) from public, anon, authenticated;
revoke all on function app_private.finish_ai_reply(uuid, uuid, text, text) from public, anon, authenticated;
revoke all on function app_private.expire_ai_reply_dispatches() from public, anon, authenticated;

commit;
