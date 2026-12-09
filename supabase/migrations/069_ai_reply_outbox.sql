begin;

create table app_private.ai_reply_outbox (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  message_revision bigint not null,
  ownership_version bigint not null,
  reply_text text not null,
  status text not null default 'PENDING'
    check (status in ('PENDING', 'PROCESSING', 'SENT', 'DELIVERED', 'FAILED', 'UNKNOWN', 'SKIPPED')),
  created_at timestamptz not null default statement_timestamp(),
  unique (conversation_id, message_revision)
);

alter table app_private.ai_reply_outbox enable row level security;
revoke all on app_private.ai_reply_outbox from public, anon, authenticated;

create function app_private.stage_ai_reply(
  p_conversation_id uuid, p_lease_token uuid, p_message_revision bigint, p_reply_text text
)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  outbox_id uuid;
begin
  if p_reply_text is null or btrim(p_reply_text) = '' or char_length(p_reply_text) > 4096 then
    raise exception 'Invalid reply text' using errcode = '22023';
  end if;
  if not app_private.finish_pending_conversation(p_conversation_id, p_lease_token, p_message_revision) then
    return null;
  end if;

  insert into app_private.ai_reply_outbox
    (account_id, conversation_id, message_revision, ownership_version, reply_text)
  select account_id, id, p_message_revision, ownership_version, p_reply_text
  from public.conversations where id = p_conversation_id
  returning id into strict outbox_id;
  return outbox_id;
end;
$$;

revoke all on function app_private.stage_ai_reply(uuid, uuid, bigint, text) from public, anon, authenticated;

commit;
