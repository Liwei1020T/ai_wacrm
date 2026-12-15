begin;

-- The inbox loaded every conversation at once; PostgREST caps a response at 1,000 rows, so older chats
-- silently vanished. These functions page the list and count the filters in the database.
-- Both run as the caller, so the conversations RLS policy still decides what a member sees.

-- One rule per inbox filter. Keep in step with src/lib/inbox/inbox-filters.ts.
create function public.inbox_filter_matches(c public.conversations, p_filter text, p_waha_contacts uuid[])
returns boolean language sql stable set search_path = '' as $$
  select case p_filter
    when 'all' then true
    when 'unread' then c.unread_count > 0
    when 'waiting' then c.status <> 'closed' and c.last_inbound_at is not null
      and (c.last_reply_at is null or c.last_reply_at < c.last_inbound_at)
    when 'needs_staff' then c.status <> 'closed' and c.handling_mode = 'HUMAN' and coalesce(c.handoff_reason, '') <> ''
    when 'staff' then c.status <> 'closed' and c.handling_mode = 'HUMAN'
    -- WhatsApp's 24-hour window closes within 2 hours; WAHA chats have no window.
    when 'expiring' then c.status <> 'closed' and c.last_inbound_at is not null
      and (c.last_reply_at is null or c.last_reply_at < c.last_inbound_at)
      and c.last_inbound_at > statement_timestamp() - interval '24 hours'
      and c.last_inbound_at <= statement_timestamp() - interval '22 hours'
      and c.contact_id <> all(p_waha_contacts)
    when 'unassigned' then c.status = 'open' and c.assigned_agent_id is null
    when 'open' then c.status = 'open'
    when 'pending' then c.status = 'pending'
    when 'closed' then c.status = 'closed'
    else false
  end
$$;

-- Lists that ask "who has waited longest" go oldest customer message first; the rest newest activity first.
create function public.inbox_sort_at(c public.conversations, p_filter text)
returns timestamptz language sql immutable set search_path = '' as $$
  select case when p_filter in ('waiting', 'needs_staff', 'expiring')
    then coalesce(c.last_inbound_at, c.created_at) else coalesce(c.last_message_at, c.created_at) end
$$;

create function public.inbox_conversations(
  p_filter text default 'all', p_tag_ids uuid[] default '{}', p_company text default null,
  p_query text default null, p_after_at timestamptz default null, p_after_id uuid default null,
  p_limit integer default 50
)
returns setof public.conversations language sql stable set search_path = '' as $$
  with waha as (select public.waha_contact_ids() as ids),
  q as (select '%' || replace(replace(replace(nullif(btrim(p_query), ''), '\', '\\'), '%', '\%'), '_', '\_') || '%' as pattern),
  -- Oldest-first filters page forwards in time, the rest backwards.
  dir as (select p_filter in ('waiting', 'needs_staff', 'expiring') as oldest_first)
  select c.*
  from public.conversations c
  join public.contacts ct on ct.id = c.contact_id
  cross join waha cross join q cross join dir
  where public.inbox_filter_matches(c, p_filter, waha.ids)
    and (p_company is null or btrim(ct.company) = p_company)
    and (cardinality(p_tag_ids) = 0 or exists (
      select from public.contact_tags t where t.contact_id = ct.id and t.tag_id = any(p_tag_ids)))
    and (q.pattern is null or ct.name ilike q.pattern or ct.phone ilike q.pattern or c.last_message_text ilike q.pattern)
    and (p_after_id is null or case when dir.oldest_first
      then (public.inbox_sort_at(c, p_filter), c.id) > (p_after_at, p_after_id)
      else (public.inbox_sort_at(c, p_filter), c.id) < (p_after_at, p_after_id) end)
  order by
    case when dir.oldest_first then public.inbox_sort_at(c, p_filter) end asc,
    case when dir.oldest_first then c.id end asc,
    public.inbox_sort_at(c, p_filter) desc, c.id desc
  limit least(greatest(p_limit, 1), 500)
$$;

-- How many chats each filter holds under the tag and company filters (search does not narrow counts).
create function public.inbox_conversation_counts(p_tag_ids uuid[] default '{}', p_company text default null)
returns jsonb language sql stable set search_path = '' as $$
  with waha as (select public.waha_contact_ids() as ids),
  base as (
    select c from public.conversations c
    join public.contacts ct on ct.id = c.contact_id
    where (p_company is null or btrim(ct.company) = p_company)
      and (cardinality(p_tag_ids) = 0 or exists (
        select from public.contact_tags t where t.contact_id = ct.id and t.tag_id = any(p_tag_ids)))
  )
  select jsonb_object_agg(f, (select count(*) from base, waha where public.inbox_filter_matches(base.c, f, waha.ids)))
  from unnest(array['all', 'unread', 'waiting', 'needs_staff', 'staff', 'unassigned', 'expiring', 'open', 'pending', 'closed']) f
$$;

create index idx_conversations_account_activity
  on public.conversations (account_id, (coalesce(last_message_at, created_at)) desc, id desc);

revoke all on function public.inbox_filter_matches(public.conversations, text, uuid[]) from public, anon;
revoke all on function public.inbox_sort_at(public.conversations, text) from public, anon;
revoke all on function public.inbox_conversations(text, uuid[], text, text, timestamptz, uuid, integer) from public, anon;
revoke all on function public.inbox_conversation_counts(uuid[], text) from public, anon;
grant execute on function public.inbox_filter_matches(public.conversations, text, uuid[]) to authenticated, service_role;
grant execute on function public.inbox_sort_at(public.conversations, text) to authenticated, service_role;
grant execute on function public.inbox_conversations(text, uuid[], text, text, timestamptz, uuid, integer) to authenticated, service_role;
grant execute on function public.inbox_conversation_counts(uuid[], text) to authenticated, service_role;

notify pgrst, 'reload schema';

commit;
