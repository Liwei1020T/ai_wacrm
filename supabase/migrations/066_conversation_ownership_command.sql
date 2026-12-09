begin;

create table app_private.conversation_ownership_audit (
  id bigint generated always as identity primary key,
  account_id uuid not null references public.accounts(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  actor_id uuid not null,
  handling_mode text not null,
  ownership_version bigint not null,
  changed_at timestamptz not null default statement_timestamp()
);
alter table app_private.conversation_ownership_audit enable row level security;
revoke all on app_private.conversation_ownership_audit from public, anon, authenticated;

create function public.set_conversation_ownership(
  p_account_id uuid, p_conversation_id uuid, p_actor_id uuid,
  p_expected_version bigint, p_mode text
)
returns table (handling_mode text, ownership_version bigint)
language plpgsql
security definer
set search_path = ''
as $$
declare
  conversation public.conversations%rowtype;
begin
  if p_mode is null or p_mode not in ('AI', 'HUMAN') or p_expected_version is null or p_expected_version < 0 then
    raise exception 'Invalid ownership command' using errcode = '22023';
  end if;
  perform 1 from public.profiles p
  where p.user_id = p_actor_id and p.account_id = p_account_id
    and p.account_role in ('owner', 'admin') for share;
  if not found then
    raise exception 'Admin membership required' using errcode = '42501';
  end if;

  select c.* into conversation from public.conversations c
  where c.id = p_conversation_id and c.account_id = p_account_id for update;
  if not found then
    raise exception 'Conversation not found' using errcode = 'P0002';
  end if;
  if conversation.ownership_version <> p_expected_version then
    raise exception 'Conversation ownership changed' using errcode = 'PT409';
  end if;
  if conversation.handling_mode <> p_mode then
    update public.conversations c set handling_mode = p_mode where c.id = conversation.id
    returning c.* into conversation;
    insert into app_private.conversation_ownership_audit
      (account_id, conversation_id, actor_id, handling_mode, ownership_version)
    values (p_account_id, p_conversation_id, p_actor_id, p_mode, conversation.ownership_version);
  end if;
  return query select conversation.handling_mode, conversation.ownership_version;
end;
$$;

revoke all on function public.set_conversation_ownership(uuid, uuid, uuid, bigint, text) from public, anon, authenticated;
grant execute on function public.set_conversation_ownership(uuid, uuid, uuid, bigint, text) to service_role;
notify pgrst, 'reload schema';

commit;
