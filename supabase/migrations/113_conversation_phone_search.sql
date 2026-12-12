begin;

create function public.find_conversations_by_phone(
  p_account_id uuid, p_terms text[], p_filter text default 'all',
  p_tag_ids uuid[] default '{}', p_company text default null
)
returns table(conversation_id uuid, matched_phone text)
language sql stable security definer set search_path = '' as $$
  with provider_phones as (
    select wc.contact_id, split_part(wc.chat_id, '@', 1) as phone
    from app_private.waha_contacts wc
    join app_private.waha_connections w on w.session_name = wc.session_name
    where w.account_id = p_account_id and wc.chat_id ~ '^[0-9]{8,15}@c[.]us$'
  ), matched_contacts as (
    select c.id, coalesce(nullif(c.phone, ''), w.phone) as phone
    from public.contacts c
    left join provider_phones w on w.contact_id = c.id
    where c.account_id = p_account_id
      and (p_company is null or btrim(c.company) = p_company)
      and (cardinality(p_tag_ids) = 0 or exists (
        select from public.contact_tags t where t.contact_id = c.id and t.tag_id = any(p_tag_ids)
      ))
      and exists (
      select 1 from unnest(p_terms) t(term)
      where t.term ~ '^[0-9]{3,17}$'
        and (c.phone_normalized like '%' || t.term || '%' or w.phone like '%' || t.term || '%')
    )
  )
  select c.id, mc.phone
  from matched_contacts mc
  join public.conversations c on c.contact_id = mc.id and c.account_id = p_account_id
  where case p_filter
    when 'all' then true
    when 'unread' then c.unread_count > 0
    when 'unassigned' then c.status = 'open' and c.assigned_agent_id is null
    when 'waiting' then c.status <> 'closed' and c.last_inbound_at is not null
      and (c.last_reply_at is null or c.last_reply_at < c.last_inbound_at)
    when 'expiring' then c.status <> 'closed'
      and (c.last_reply_at is null or c.last_reply_at < c.last_inbound_at)
      and c.last_inbound_at > statement_timestamp() - interval '24 hours'
      and c.last_inbound_at <= statement_timestamp() - interval '22 hours'
    else c.status = p_filter
  end
  order by case when p_filter in ('waiting', 'expiring') then c.last_inbound_at end,
    c.last_message_at desc nulls last, c.id
  limit 101;
$$;
revoke all on function public.find_conversations_by_phone(uuid, text[], text, uuid[], text) from public, anon, authenticated;
grant execute on function public.find_conversations_by_phone(uuid, text[], text, uuid[], text) to service_role;

notify pgrst, 'reload schema';
commit;
