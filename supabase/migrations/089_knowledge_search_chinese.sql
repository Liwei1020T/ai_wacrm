-- The 'simple' parser does not split Chinese, so a Chinese question became one token that never
-- matched. Chinese runs in the query now also match on their two-character pairs.
create or replace function public.match_ai_knowledge_fts(p_account_id uuid, p_query text, p_match_count integer)
returns table(id uuid, content text, rank real)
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
    select c.id, c.content,
           case when a.query is not null and c.fts @@ a.query then ts_rank(c.fts, a.query) else 0 end
             + 0.1 * (select count(*) from unnest(h.pairs) p where strpos(c.content, p) > 0) as rank
    from ai_knowledge_chunks c
    cross join any_term a
    cross join han h
    where c.account_id = p_account_id
  )
  select id, content, rank::real from scored where rank > 0
  order by rank desc
  limit greatest(p_match_count, 0);
$$;

revoke all on function public.match_ai_knowledge_fts(uuid, text, integer) from public;
grant execute on function public.match_ai_knowledge_fts(uuid, text, integer) to authenticated, service_role;
