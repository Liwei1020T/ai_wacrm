-- Knowledge base managed in Academy: category, language tag and on/off per document.
-- Disabled documents are never retrieved. Admins can ask the real agent a test question:
-- the worker answers it with the account's live sessions, pricing and knowledge, sends nothing
-- and writes no conversation, booking or memory.
begin;

alter table public.ai_knowledge_documents
  add column if not exists category text not null default 'GENERAL'
    check (category in ('FAQ', 'POLICY', 'CLASS', 'GENERAL')),
  add column if not exists language text check (language in ('en', 'zh', 'ms')),
  add column if not exists enabled boolean not null default true;

-- Same scoring as 089; only enabled documents, and the document title for previews.
drop function if exists public.match_ai_knowledge_fts(uuid, text, integer);
create function public.match_ai_knowledge_fts(p_account_id uuid, p_query text, p_match_count integer)
returns table(id uuid, content text, rank real, document_id uuid, title text)
language sql
stable
set search_path to 'public'
as $$
  with any_term as (
    select string_agg(
             '''' || replace(replace(lexeme, '\', '\\'), '''', '''''') || '''',
             ' | '
           )::tsquery as query
    from unnest(tsvector_to_array(to_tsvector('simple', coalesce(p_query, '')))) as lexeme
  ),
  han as (
    select coalesce(array_agg(distinct substr(m.r[1], i, 2)), '{}') as pairs
    from regexp_matches(coalesce(p_query, ''), '([一-鿿]{2,})', 'g') as m(r)
    cross join lateral generate_series(1, char_length(m.r[1]) - 1) as i
  ),
  scored as (
    select c.id, c.content, d.id as document_id, d.title,
           case when a.query is not null and c.fts @@ a.query then ts_rank(c.fts, a.query) else 0 end
             + 0.1 * (select count(*) from unnest(h.pairs) p where strpos(c.content, p) > 0) as rank
    from ai_knowledge_chunks c
    join ai_knowledge_documents d on d.id = c.document_id and d.enabled
    cross join any_term a
    cross join han h
    where c.account_id = p_account_id
  )
  select id, content, rank::real, document_id, title from scored where rank > 0
  order by rank desc
  limit greatest(p_match_count, 0);
$$;
revoke all on function public.match_ai_knowledge_fts(uuid, text, integer) from public;
grant execute on function public.match_ai_knowledge_fts(uuid, text, integer) to authenticated, service_role;

create or replace function public.match_ai_knowledge_semantic(p_account_id uuid, p_query_embedding text, p_match_count integer)
returns table(id uuid, content text, distance real)
language sql
stable
set search_path to 'public'
as $$
  select c.id, c.content, (c.embedding <=> p_query_embedding::vector(1536)) as distance
  from ai_knowledge_chunks c
  join ai_knowledge_documents d on d.id = c.document_id and d.enabled
  where c.account_id = p_account_id and c.embedding is not null
  order by c.embedding <=> p_query_embedding::vector(1536)
  limit greatest(p_match_count, 0);
$$;

create table if not exists public.ai_test_questions (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  question text not null check (char_length(btrim(question)) between 1 and 500),
  status text not null default 'PENDING' check (status in ('PENDING', 'PROCESSING', 'DONE', 'FAILED')),
  reply text,
  handoff text,
  sources jsonb not null default '[]',
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  answered_at timestamptz
);
create index if not exists ai_test_questions_account_idx on public.ai_test_questions(account_id, created_at desc);
create index if not exists ai_test_questions_pending_idx on public.ai_test_questions(created_at) where status in ('PENDING', 'PROCESSING');
alter table public.ai_test_questions enable row level security;
drop policy if exists ai_test_questions_select on public.ai_test_questions;
create policy ai_test_questions_select on public.ai_test_questions for select to authenticated
  using (public.is_account_member(account_id));
drop policy if exists ai_test_questions_insert on public.ai_test_questions;
create policy ai_test_questions_insert on public.ai_test_questions for insert to authenticated
  with check (public.is_account_member(account_id, 'admin') and created_by = auth.uid() and status = 'PENDING'
    and reply is null and handoff is null and sources = '[]' and claimed_at is null and answered_at is null);
revoke all on public.ai_test_questions from anon, authenticated;

-- Each question costs a model call: cap it here, since admins can insert through the REST API too.
create or replace function public.limit_ai_test_questions()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtext('ai_test_questions'), hashtext(new.account_id::text));
  if (select count(*) from public.ai_test_questions
      where account_id = new.account_id and created_at > now() - interval '24 hours') >= 100 then
    raise exception 'Test limit reached (100 per day)' using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke all on function public.limit_ai_test_questions() from public, anon, authenticated;
drop trigger if exists limit_ai_test_questions on public.ai_test_questions;
create trigger limit_ai_test_questions before insert on public.ai_test_questions
  for each row execute function public.limit_ai_test_questions();
grant select, insert on public.ai_test_questions to authenticated;

-- Worker: oldest open question; a crashed claim is retried after two minutes, and anything
-- older than ten minutes is closed as failed.
create or replace function public.claim_ai_test_question()
returns setof public.ai_test_questions language plpgsql security definer set search_path = '' as $$
begin
  update public.ai_test_questions set status = 'FAILED', answered_at = now()
  where status in ('PENDING', 'PROCESSING') and created_at < now() - interval '10 minutes';
  return query
  update public.ai_test_questions q set status = 'PROCESSING', claimed_at = now()
  where q.id = (select t.id from public.ai_test_questions t
    where t.status = 'PENDING' or (t.status = 'PROCESSING' and t.claimed_at < now() - interval '2 minutes')
    order by t.created_at for update skip locked limit 1)
  returning q.*;
end $$;

create or replace function public.finish_ai_test_question(p_id uuid, p_reply text, p_handoff text, p_sources jsonb)
returns boolean language sql security definer set search_path = '' as $$
  update public.ai_test_questions
  set status = case when p_reply is null and p_handoff is null then 'FAILED' else 'DONE' end,
      reply = p_reply, handoff = p_handoff, sources = coalesce(p_sources, '[]'), answered_at = now()
  where id = p_id and status = 'PROCESSING'
  returning true;
$$;

-- The account part of get_agent_context (migration 091) without a customer: no phone, memory,
-- students, bookings, draft or confirmation template.
create or replace function public.get_agent_test_context(p_account_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'today', (now() at time zone 'Asia/Kuala_Lumpur')::date,
    'phone', null, 'memory', null, 'students', '[]'::jsonb, 'bookings', '[]'::jsonb, 'draft', null,
    'sessions', coalesce((select jsonb_agg(x order by x->>'startAt') from (
      select jsonb_build_object('id', cs.id, 'startAt', to_char(cs.start_at at time zone 'Asia/Kuala_Lumpur', 'YYYY-MM-DD"T"HH24:MI:SS"+08:00"'), 'endAt', to_char(cs.end_at at time zone 'Asia/Kuala_Lumpur', 'YYYY-MM-DD"T"HH24:MI:SS"+08:00"'), 'class', k.name,
        'minAge', k.min_age, 'maxAge', k.max_age, 'venue', v.name, 'area', a.name,
        -- Shown to the parent in the confirmed-booking message (owner decision 2026-12-09); the worker hides it from the model.
        'coach', (select jsonb_build_object('name', co.name, 'phone', co.phone)
          from public.coach_assignments ca join public.coaches co on co.id = ca.coach_id and co.active
          where ca.session_id = cs.id or (ca.session_id is null and ca.schedule_id = cs.schedule_id)
          order by ca.session_id is not null desc, ca.priority, co.name limit 1)) as x
      from public.class_sessions cs
      join public.class_types k on k.id = cs.class_type_id and k.active
      join public.venues v on v.id = cs.venue_id and v.active
      join public.areas a on a.id = v.area_id and a.active
      where cs.account_id = p_account_id and cs.status = 'SCHEDULED' and cs.trial_available
        and cs.start_at > now() and cs.start_at < now() + interval '21 days'
      order by cs.start_at limit 150) rows), '[]'),
    'pricing', coalesce((select jsonb_agg(jsonb_build_object('class', k.name, 'venue', v.name, 'amount', p.amount,
        'currency', p.currency, 'cycle', p.billing_cycle))
      from public.pricing_plans p
      join public.class_types k on k.id = p.class_type_id
      left join public.venues v on v.id = p.venue_id
      where p.account_id = p_account_id and p.active
        and p.effective_from <= (now() at time zone 'Asia/Kuala_Lumpur')::date
        and (p.effective_to is null or p.effective_to >= (now() at time zone 'Asia/Kuala_Lumpur')::date)), '[]'),
    'accountId', p_account_id
  );
$$;

revoke all on function public.claim_ai_test_question() from public, anon, authenticated;
revoke all on function public.finish_ai_test_question(uuid, text, text, jsonb) from public, anon, authenticated;
revoke all on function public.get_agent_test_context(uuid) from public, anon, authenticated;
grant execute on function public.claim_ai_test_question() to service_role;
grant execute on function public.finish_ai_test_question(uuid, text, text, jsonb) to service_role;
grant execute on function public.get_agent_test_context(uuid) to service_role;

do $$
declare t text;
begin
  foreach t in array array['ai_knowledge_documents', 'ai_test_questions'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

commit;
