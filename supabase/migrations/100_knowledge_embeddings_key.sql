-- Semantic knowledge search for the WhatsApp agent: an embeddings key set from Academy →
-- Knowledge base without configuring the upstream chat bot. The key is stored encrypted by the
-- app (ENCRYPTION_KEY) in a private table; only admins and the service role can read or set it.
begin;

create table if not exists app_private.account_embeddings_keys (
  account_id uuid primary key references public.accounts(id) on delete cascade,
  encrypted_key text not null,
  updated_at timestamptz not null default now()
);
revoke all on app_private.account_embeddings_keys from public, anon, authenticated;

create or replace function public.get_account_embeddings_key(p_account_id uuid)
returns text language plpgsql stable security definer set search_path = '' as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' and not public.is_account_member(p_account_id, 'admin') then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  return (select encrypted_key from app_private.account_embeddings_keys where account_id = p_account_id);
end $$;

create or replace function public.set_account_embeddings_key(p_account_id uuid, p_encrypted_key text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' and not public.is_account_member(p_account_id, 'admin') then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  if p_encrypted_key is null then
    delete from app_private.account_embeddings_keys where account_id = p_account_id;
  else
    insert into app_private.account_embeddings_keys(account_id, encrypted_key) values (p_account_id, p_encrypted_key)
    on conflict (account_id) do update set encrypted_key = excluded.encrypted_key, updated_at = now();
  end if;
end $$;

revoke all on function public.get_account_embeddings_key(uuid) from public, anon;
revoke all on function public.set_account_embeddings_key(uuid, text) from public, anon;
grant execute on function public.get_account_embeddings_key(uuid) to authenticated, service_role;
grant execute on function public.set_account_embeddings_key(uuid, text) to authenticated, service_role;

-- Semantic matches carry the document title too, for the test box's "Used:" line.
drop function if exists public.match_ai_knowledge_semantic(uuid, text, integer);
create function public.match_ai_knowledge_semantic(p_account_id uuid, p_query_embedding text, p_match_count integer)
returns table(id uuid, content text, distance real, title text)
language sql
stable
set search_path to 'public'
as $$
  select c.id, c.content, (c.embedding <=> p_query_embedding::vector(1536)) as distance, d.title
  from ai_knowledge_chunks c
  join ai_knowledge_documents d on d.id = c.document_id and d.enabled
  where c.account_id = p_account_id and c.embedding is not null
  order by c.embedding <=> p_query_embedding::vector(1536)
  limit greatest(p_match_count, 0);
$$;
revoke all on function public.match_ai_knowledge_semantic(uuid, text, integer) from public;
grant execute on function public.match_ai_knowledge_semantic(uuid, text, integer) to authenticated, service_role;

commit;
