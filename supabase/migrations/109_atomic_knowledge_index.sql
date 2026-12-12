begin;

alter table public.ai_knowledge_documents add column index_state text not null default 'PENDING'
  check (index_state in ('PENDING', 'READY', 'KEYWORD_ONLY', 'FAILED'));

update public.ai_knowledge_documents d set index_state = 'READY'
where exists (select from public.ai_knowledge_chunks c where c.document_id = d.id and c.account_id = d.account_id);

create function public.mark_knowledge_index_pending()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.content is distinct from old.content then new.index_state := 'PENDING'; end if;
  return new;
end;
$$;
revoke all on function public.mark_knowledge_index_pending() from public, anon, authenticated;
create trigger mark_knowledge_index_pending before update of content on public.ai_knowledge_documents
for each row execute function public.mark_knowledge_index_pending();

create function public.replace_knowledge_chunks(
  p_account_id uuid, p_document_id uuid, p_content text, p_chunks jsonb, p_keyword_only boolean
)
returns boolean language plpgsql set search_path = public, extensions as $$
begin
  if current_user <> 'service_role' and not public.is_account_member(p_account_id, 'admin') then
    raise exception 'Admin membership required' using errcode = '42501';
  end if;
  perform from public.ai_knowledge_documents d
    where d.id = p_document_id and d.account_id = p_account_id and d.content = p_content for update;
  if not found then return false; end if;

  delete from public.ai_knowledge_chunks where account_id = p_account_id and document_id = p_document_id;
  insert into public.ai_knowledge_chunks(account_id, document_id, chunk_index, content, embedding)
  select p_account_id, p_document_id, (piece.ordinal - 1)::int, piece.row->>'content', (piece.row->>'embedding')::vector(1536)
  from jsonb_array_elements(p_chunks) with ordinality as piece(row, ordinal);
  update public.ai_knowledge_documents set index_state = case when p_keyword_only then 'KEYWORD_ONLY' else 'READY' end
  where id = p_document_id and account_id = p_account_id;
  return true;
end;
$$;
revoke all on function public.replace_knowledge_chunks(uuid, uuid, text, jsonb, boolean) from public, anon;
grant execute on function public.replace_knowledge_chunks(uuid, uuid, text, jsonb, boolean) to authenticated, service_role;

notify pgrst, 'reload schema';
commit;
