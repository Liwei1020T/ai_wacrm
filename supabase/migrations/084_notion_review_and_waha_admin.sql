-- SPEC §12 review-before-publish, and §5.3 admin-managed WAHA bindings.
begin;

create table public.notion_documents (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  page_id text not null,
  title text not null,
  source_url text not null,
  content text not null,
  content_hash text not null,
  last_edited_time timestamptz,
  fetched_at timestamptz not null default now(),
  status text not null default 'PENDING_REVIEW' check (status in ('PENDING_REVIEW', 'PUBLISHED', 'REJECTED', 'MISSING')),
  published_hash text,
  published_version int not null default 0,
  knowledge_document_id uuid references public.ai_knowledge_documents(id) on delete set null,
  unique (account_id, page_id)
);
alter table public.notion_documents enable row level security;
create policy notion_documents_select on public.notion_documents for select using (is_account_member(account_id));
revoke insert, update, delete on public.notion_documents from anon, authenticated;

create function public.list_waha_connections(p_account_id uuid)
returns table (session_name text, enabled boolean, purpose text, phone text)
language sql stable security definer set search_path = '' as $$
  select w.session_name, w.enabled, w.purpose, w.phone from app_private.waha_connections w
  where w.account_id = p_account_id order by w.session_name;
$$;

create function public.save_waha_connection(
  p_account_id uuid, p_actor_id uuid, p_session text, p_enabled boolean, p_purpose text, p_phone text
)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app_private.require_admin(p_account_id, p_actor_id);
  insert into app_private.waha_connections as w (session_name, account_id, enabled, purpose, phone)
  values (p_session, p_account_id, p_enabled, p_purpose, p_phone)
  on conflict (session_name) do update set enabled = excluded.enabled, purpose = excluded.purpose, phone = excluded.phone
  where w.account_id = excluded.account_id;
  if not found then raise exception 'SESSION_IN_USE' using errcode = 'PT409'; end if;
end;
$$;

revoke all on function public.list_waha_connections(uuid), public.save_waha_connection(uuid, uuid, text, boolean, text, text)
  from public, anon, authenticated;
grant execute on function public.list_waha_connections(uuid), public.save_waha_connection(uuid, uuid, text, boolean, text, text)
  to service_role;
notify pgrst, 'reload schema';
commit;
