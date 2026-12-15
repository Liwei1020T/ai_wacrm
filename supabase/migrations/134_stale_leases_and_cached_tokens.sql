begin;

-- A customer message that arrives while a turn runs moves the revision on. The old turn can then neither
-- finish nor fail its revision, so its lease held the conversation until it expired, 60 s after the claim,
-- and the new message waited that long. Release it at once, without the retry backoff, and give back the
-- attempt: it was superseded by new input, not a failure.
create function app_private.release_stale_lease(p_conversation_id uuid, p_lease_token uuid, p_message_revision bigint)
returns void language sql set search_path = '' as $$
  update app_private.conversation_pending
  set lease_token = null, lease_until = null, attempt_count = greatest(attempt_count - 1, 0)
  where conversation_id = p_conversation_id and lease_token = p_lease_token
    and message_revision <> p_message_revision;
$$;
revoke all on function app_private.release_stale_lease(uuid, uuid, bigint) from public, anon, authenticated;

create or replace function public.fail_conversation_work(
  p_conversation_id uuid, p_lease_token uuid, p_message_revision bigint
)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if app_private.fail_pending_conversation(p_conversation_id, p_lease_token, p_message_revision) then
    return true;
  end if;
  perform app_private.release_stale_lease(p_conversation_id, p_lease_token, p_message_revision);
  return false;
end $$;

create or replace function public.apply_agent_turn(p_conversation_id uuid,p_lease_token uuid,p_message_revision bigint,p_turn jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 if not app_private.apply_agent_turn(p_conversation_id,p_lease_token,p_message_revision,p_turn) then
  perform app_private.release_stale_lease(p_conversation_id,p_lease_token,p_message_revision);
  return false;
 end if;
 if p_turn->>'handoff' is not null then
  update public.agent_attempts a set staff_brief=left(p_turn->>'staffBrief',500),handoff_version=c.ownership_version
   from public.conversations c where c.id=p_conversation_id and a.conversation_id=c.id and a.account_id=c.account_id
    and a.revision=p_message_revision and a.purpose='decision' and a.result='handoff' and a.handoff_version is null;
 end if;
 return true;
end $$;

-- Prompt tokens the provider served from its cache (usage.prompt_tokens_details.cached_tokens).
alter table public.agent_attempts add column cached_tokens integer;

notify pgrst, 'reload schema';

commit;
