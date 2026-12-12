begin;
alter table app_private.conversation_ownership_audit
  add column api_key_id uuid,
  drop constraint conversation_ownership_audit_source_check,
  add constraint conversation_ownership_audit_source_check check (
    (api_key_id is null and (
      (source = 'CRM' and actor_id is not null and provider_message_id is null)
      or (source = 'WAHA_APP' and actor_id is null and provider_message_id is not null)
      or (source = 'SYSTEM' and actor_id is null and provider_message_id is null)
    )) or (source = 'PUBLIC_API' and api_key_id is not null and actor_id is null and provider_message_id is null)
  );

create function app_private.apply_manual_takeover(
  p_account_id uuid, p_conversation_id uuid, p_actor_id uuid, p_api_key_id uuid
)
returns void language plpgsql set search_path = '' as $$
declare version bigint;
begin
  update public.conversations c
  set handling_mode = 'HUMAN', ai_autoreply_disabled = true
  where c.id = p_conversation_id and c.account_id = p_account_id
    and (c.handling_mode <> 'HUMAN' or not coalesce(c.ai_autoreply_disabled, false))
  returning c.ownership_version into version;

  if found then
    insert into app_private.conversation_ownership_audit
      (account_id, conversation_id, actor_id, api_key_id, handling_mode, ownership_version, source)
    values (p_account_id, p_conversation_id, p_actor_id, p_api_key_id, 'HUMAN', version,
      case when p_api_key_id is null then 'CRM' else 'PUBLIC_API' end);
  elsif not exists (
    select from public.conversations c where c.id = p_conversation_id and c.account_id = p_account_id
  ) then
    raise exception 'Conversation not found' using errcode = 'P0002';
  end if;
end;
$$;
revoke all on function app_private.apply_manual_takeover(uuid, uuid, uuid, uuid) from public, anon, authenticated;

create or replace function public.take_over_before_manual_send(
  p_account_id uuid, p_conversation_id uuid, p_actor_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1 from public.profiles p
  where p.user_id = p_actor_id and p.account_id = p_account_id
    and p.account_role in ('owner', 'admin', 'agent') for share;
  if not found then
    raise exception 'Agent membership required' using errcode = '42501';
  end if;

  perform app_private.apply_manual_takeover(p_account_id, p_conversation_id, p_actor_id, null);
end;
$$;

create function public.take_over_before_api_send(
  p_account_id uuid, p_conversation_id uuid, p_api_key_id uuid
)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform from public.api_keys k where k.id = p_api_key_id and k.account_id = p_account_id
    and k.revoked_at is null and (k.expires_at is null or k.expires_at > statement_timestamp())
    and 'messages:send' = any(k.scopes) for share;
  if not found then raise exception 'Active send key required' using errcode = '42501'; end if;
  perform app_private.apply_manual_takeover(p_account_id, p_conversation_id, null, p_api_key_id);
end;
$$;
revoke all on function public.take_over_before_api_send(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.take_over_before_api_send(uuid, uuid, uuid) to service_role;

notify pgrst, 'reload schema';
commit;
