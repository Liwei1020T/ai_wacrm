begin;

create function public.take_over_before_manual_send(
  p_account_id uuid, p_conversation_id uuid, p_actor_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  version bigint;
begin
  perform 1 from public.profiles p
  where p.user_id = p_actor_id and p.account_id = p_account_id
    and p.account_role in ('owner', 'admin', 'agent') for share;
  if not found then
    raise exception 'Agent membership required' using errcode = '42501';
  end if;

  update public.conversations c
  set handling_mode = 'HUMAN', ai_autoreply_disabled = true
  where c.id = p_conversation_id and c.account_id = p_account_id
    and (c.handling_mode <> 'HUMAN' or not coalesce(c.ai_autoreply_disabled, false))
  returning c.ownership_version into version;

  if found then
    insert into app_private.conversation_ownership_audit
      (account_id, conversation_id, actor_id, handling_mode, ownership_version)
    values (p_account_id, p_conversation_id, p_actor_id, 'HUMAN', version);
  elsif not exists (
    select from public.conversations c where c.id = p_conversation_id and c.account_id = p_account_id
  ) then
    raise exception 'Conversation not found' using errcode = 'P0002';
  end if;
end;
$$;

revoke all on function public.take_over_before_manual_send(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.take_over_before_manual_send(uuid, uuid, uuid) to service_role;
notify pgrst, 'reload schema';

commit;
