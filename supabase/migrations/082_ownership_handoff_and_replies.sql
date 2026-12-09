-- SPEC §9 ownership/reopen/handoff, §10.3 degradation, and AI replies in CRM history.
begin;

alter table public.conversations
  add column resume_on_reopen text not null default 'HUMAN' check (resume_on_reopen in ('AI', 'HUMAN')),
  add column handoff_reason text;

alter table app_private.conversation_ownership_audit
  drop constraint conversation_ownership_audit_source_check,
  add constraint conversation_ownership_audit_source_check check (
    (source = 'CRM' and actor_id is not null and provider_message_id is null)
    or (source = 'WAHA_APP' and actor_id is null and provider_message_id is not null)
    or (source = 'SYSTEM' and actor_id is null and provider_message_id is null)
  );

alter table app_private.ai_reply_outbox
  add column kind text not null default 'REPLY' check (kind in ('REPLY', 'HANDOFF_NOTICE')),
  add column sent_at timestamptz,
  drop constraint ai_reply_outbox_conversation_id_message_revision_key,
  add constraint ai_reply_outbox_revision_kind_key unique (conversation_id, message_revision, kind);

-- Private per-customer memory (SPEC §6.1, §13).
create table app_private.customer_memories (
  contact_id uuid primary key references public.contacts(id) on delete cascade,
  account_id uuid not null references public.accounts(id) on delete cascade,
  language text check (language in ('en', 'zh', 'ms')),
  interest text check (char_length(interest) <= 200),
  updated_at timestamptz not null default now()
);

create table app_private.ai_turn_log (
  id bigint generated always as identity primary key,
  account_id uuid not null references public.accounts(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index on app_private.ai_turn_log(account_id, created_at);
alter table app_private.customer_memories enable row level security;
alter table app_private.ai_turn_log enable row level security;
revoke all on app_private.customer_memories, app_private.ai_turn_log from public, anon, authenticated;

create function app_private.is_coach_contact(p_contact uuid)
returns boolean language sql stable set search_path = '' as $$
  select exists (
    select from public.contacts c
    join public.coaches coach on coach.account_id = c.account_id and coach.active
    left join app_private.waha_contacts w on w.contact_id = c.id
    where c.id = p_contact
      and ltrim(coach.phone, '+') in (
        regexp_replace(coalesce(c.phone, ''), '[^0-9]', '', 'g'),
        case when w.chat_id like '%@c.us' then split_part(w.chat_id, '@', 1) end
      )
  );
$$;

create or replace function app_private.fence_conversation_ownership()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  reopened boolean := false;
begin
  if tg_op = 'INSERT' then
    if new.handling_mode <> 'HUMAN' or new.ownership_version <> 0 or new.resume_on_reopen <> 'HUMAN' then
      raise exception 'Conversation ownership starts in HUMAN mode' using errcode = '42501';
    end if;
    if not app_private.is_coach_contact(new.contact_id) then
      new.handling_mode := coalesce((select s.new_conversation_mode from public.business_settings s
        where s.account_id = new.account_id), 'HUMAN');
      new.resume_on_reopen := new.handling_mode;
    end if;
    return new;
  end if;

  reopened := old.status = 'closed' and new.status <> 'closed';

  if (new.handling_mode, new.ownership_version, new.resume_on_reopen)
       is distinct from (old.handling_mode, old.ownership_version, old.resume_on_reopen)
    and current_setting('role') not in ('service_role', 'postgres')
    and not (current_setting('role') = 'none' and session_user = 'postgres') then
    raise exception 'Conversation ownership requires a server command' using errcode = '42501';
  end if;

  -- An ordinary close keeps the current owner; only an explicit resolve changes that.
  if new.status = 'closed' and old.status <> 'closed' and new.ownership_version = old.ownership_version then
    new.resume_on_reopen := new.handling_mode;
  end if;

  if reopened and new.handling_mode = old.handling_mode then
    new.handling_mode := old.resume_on_reopen;
  end if;

  if new.handling_mode is not distinct from old.handling_mode
    and new.ownership_version is not distinct from old.ownership_version then
    return new;
  end if;

  new.ownership_version := old.ownership_version + 1;
  if new.handling_mode = 'AI' then
    new.handoff_reason := null;
    update app_private.conversation_pending
    set lease_token = null, lease_until = null, attempt_count = 0, dead_lettered_at = null
    where conversation_id = old.id;
  else
    update app_private.conversation_pending set lease_token = null, lease_until = null
    where conversation_id = old.id;
  end if;
  return new;
end;
$$;
drop trigger fence_conversation_ownership on public.conversations;
create trigger fence_conversation_ownership
before insert or update of handling_mode, ownership_version, resume_on_reopen, status on public.conversations
for each row execute function app_private.fence_conversation_ownership();

create function public.resolve_conversation(
  p_account_id uuid, p_conversation_id uuid, p_actor_id uuid, p_expected_version bigint, p_resume text
)
returns table (handling_mode text, ownership_version bigint)
language plpgsql security definer set search_path = '' as $$
declare
  conversation public.conversations%rowtype;
begin
  if p_resume is null or p_resume not in ('AI', 'HUMAN') then
    raise exception 'Invalid resolve command' using errcode = '22023';
  end if;
  perform 1 from public.profiles p where p.user_id = p_actor_id and p.account_id = p_account_id
    and p.account_role in ('owner', 'admin') for share;
  if not found then raise exception 'Admin membership required' using errcode = '42501'; end if;
  select c.* into conversation from public.conversations c
  where c.id = p_conversation_id and c.account_id = p_account_id for update;
  if not found then raise exception 'Conversation not found' using errcode = 'P0002'; end if;
  if conversation.ownership_version is distinct from p_expected_version then
    raise exception 'Conversation ownership changed' using errcode = 'PT409';
  end if;
  update public.conversations c
  set status = 'closed', resume_on_reopen = p_resume, ownership_version = c.ownership_version + 1
  where c.id = conversation.id returning c.* into conversation;
  insert into app_private.conversation_ownership_audit
    (account_id, conversation_id, actor_id, handling_mode, ownership_version)
  values (p_account_id, p_conversation_id, p_actor_id, conversation.handling_mode, conversation.ownership_version);
  return query select conversation.handling_mode, conversation.ownership_version;
end;
$$;

create function app_private.handoff_notice(p_language text)
returns text language sql immutable set search_path = '' as $$
  select case p_language
    when 'zh' then '已为您转接人工客服，请稍候，我们的同事会回复您。'
    when 'ms' then 'Perbualan anda telah diserahkan kepada staf kami. Sila tunggu balasan.'
    else 'I have passed your conversation to our team. Please wait for a staff member to reply.'
  end;
$$;

-- Switches to HUMAN and queues exactly one waiting notice (SPEC §9).
create function app_private.request_handoff(p_conversation_id uuid, p_reason text)
returns boolean language plpgsql set search_path = '' as $$
declare
  conversation public.conversations%rowtype;
  revision bigint;
begin
  update public.conversations c
  set handling_mode = 'HUMAN', ai_autoreply_disabled = true, handoff_reason = p_reason
  where c.id = p_conversation_id and c.handling_mode = 'AI'
  returning c.* into conversation;
  if not found then return false; end if;

  insert into app_private.conversation_ownership_audit
    (account_id, conversation_id, handling_mode, ownership_version, source)
  values (conversation.account_id, conversation.id, 'HUMAN', conversation.ownership_version, 'SYSTEM');
  select p.message_revision into revision from app_private.conversation_pending p
  where p.conversation_id = conversation.id;
  if revision is not null then
    update app_private.conversation_pending set completed_revision = revision
    where conversation_id = conversation.id;
    insert into app_private.ai_reply_outbox
      (account_id, conversation_id, message_revision, ownership_version, reply_text, kind)
    values (conversation.account_id, conversation.id, revision, conversation.ownership_version,
      app_private.handoff_notice((select m.language from app_private.customer_memories m
        where m.contact_id = conversation.contact_id)), 'HANDOFF_NOTICE')
    on conflict do nothing;
  end if;
  perform app_private.raise_action(conversation.account_id, 'HANDOFF', conversation.id, p_reason);
  return true;
end;
$$;

create or replace function app_private.claim_ai_reply(p_id uuid)
returns setof app_private.ai_reply_outbox
language plpgsql set search_path = '' as $$
declare
  reply app_private.ai_reply_outbox%rowtype;
  conversation public.conversations%rowtype;
  current_revision bigint;
begin
  select * into reply from app_private.ai_reply_outbox where id = p_id and status = 'PENDING';
  if not found then return; end if;
  select * into conversation from public.conversations where id = reply.conversation_id for update;
  select message_revision into current_revision from app_private.conversation_pending
  where conversation_id = reply.conversation_id for update;

  if conversation.ownership_version is distinct from reply.ownership_version
    or (reply.kind = 'REPLY' and (conversation.handling_mode is distinct from 'AI'
      or current_revision is distinct from reply.message_revision)) then
    update app_private.ai_reply_outbox set status = 'SKIPPED' where id = p_id and status = 'PENDING';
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

-- A provider-accepted reply becomes part of CRM history in the same transaction.
create or replace function public.finish_ai_dispatch_work(
  p_id uuid, p_token uuid, p_status text, p_provider_message_id text,
  p_waha_session text default null, p_meta_phone_number_id text default null
)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  reply app_private.ai_reply_outbox%rowtype;
begin
  if not app_private.finish_ai_reply(p_id, p_token, p_status, p_provider_message_id) then
    return false;
  end if;
  if p_status = 'SENT' then
    update app_private.ai_reply_outbox set receipt_waha_session = p_waha_session,
      receipt_meta_phone_number_id = p_meta_phone_number_id, sent_at = clock_timestamp()
    where id = p_id returning * into reply;
    insert into public.messages
      (conversation_id, sender_type, content_type, content_text, message_id, status, ai_generated)
    values (reply.conversation_id, 'bot', 'text', reply.reply_text, p_provider_message_id, 'sent', true)
    on conflict (conversation_id, message_id) do nothing;
    update public.conversations set last_message_text = reply.reply_text, last_message_at = now()
    where id = reply.conversation_id;
  else
    select * into reply from app_private.ai_reply_outbox where id = p_id;
    perform app_private.raise_action(reply.account_id, 'REPLY_' || p_status, reply.id, reply.conversation_id::text);
  end if;
  return true;
end;
$$;

create or replace function public.claim_conversation_work()
returns table (conversation_id uuid, lease_token uuid, message_revision bigint)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  job app_private.conversation_pending%rowtype;
  conversation public.conversations%rowtype;
  turn_limit int;
  dead record;
begin
  select * into job from app_private.claim_pending_conversation();

  for dead in
    select p.conversation_id as id from app_private.conversation_pending p
    join public.conversations c on c.id = p.conversation_id
    where p.dead_lettered_at is not null and c.handling_mode = 'AI' limit 20
  loop
    perform app_private.request_handoff(dead.id, 'AI_UNAVAILABLE');
  end loop;

  if job.conversation_id is null then return; end if;
  select * into conversation from public.conversations c where c.id = job.conversation_id;
  if app_private.is_coach_contact(conversation.contact_id) then
    perform app_private.request_handoff(conversation.id, 'COACH_CONTACT');
    update app_private.ai_reply_outbox o set status = 'SKIPPED'
    where o.conversation_id = conversation.id and o.status = 'PENDING';
    return;
  end if;
  select coalesce((select s.daily_ai_turn_limit from public.business_settings s
    where s.account_id = conversation.account_id), 200) into turn_limit;
  if (select count(*) from app_private.ai_turn_log l where l.account_id = conversation.account_id
      and l.created_at >= date_trunc('day', now() at time zone 'Asia/Kuala_Lumpur') at time zone 'Asia/Kuala_Lumpur')
      >= turn_limit then
    perform app_private.request_handoff(conversation.id, 'AI_BUDGET');
    return;
  end if;
  insert into app_private.ai_turn_log(account_id, conversation_id) values (conversation.account_id, conversation.id);
  return query select job.conversation_id, job.lease_token, job.message_revision;
end;
$$;

revoke all on function public.resolve_conversation(uuid, uuid, uuid, bigint, text) from public, anon, authenticated;
grant execute on function public.resolve_conversation(uuid, uuid, uuid, bigint, text) to service_role;
revoke all on function app_private.is_coach_contact(uuid), app_private.request_handoff(uuid, text),
  app_private.handoff_notice(text) from public, anon, authenticated;
notify pgrst, 'reload schema';
commit;
