-- 135: the inbox pages through every conversation once, in order, and counts filters in the database.
begin;
do $$
declare
  u uuid := '00000000-0000-4000-8000-000000000135'; other uuid := '00000000-0000-4000-8000-000000000136';
  acc uuid; other_acc uuid; contact uuid; tag uuid; i int;
  seen uuid[] := '{}'; page public.conversations[]; last public.conversations; counts jsonb; n int;
begin
  insert into auth.users(id, email, raw_app_meta_data) values
    (u, 'inbox-pages@example.invalid', '{"invite_exempt":true}'),
    (other, 'inbox-other@example.invalid', '{"invite_exempt":true}');
  select account_id into strict acc from public.profiles where user_id = u;
  select account_id into strict other_acc from public.profiles where user_id = other;
  insert into public.tags(account_id, user_id, name) values (acc, u, 'Junior') returning id into tag;

  for i in 1..120 loop
    insert into public.contacts(user_id, account_id, phone, name)
      values (u, acc, '+6012000' || lpad(i::text, 4, '0'), case when i = 7 then 'Ms 100% Tan' else 'Parent ' || i end)
      returning id into contact;
    if i % 10 = 0 then insert into public.contact_tags(contact_id, tag_id) values (contact, tag); end if;
    -- Every third chat waits for a reply; two chats share a timestamp to test the id tie-break.
    insert into public.conversations(user_id, account_id, contact_id, unread_count, last_message_at, last_inbound_at, last_reply_at)
      values (u, acc, contact, (i % 4 = 0)::int,
        now() - make_interval(mins => case when i = 61 then 60 else i end),
        now() - make_interval(hours => 30 + i),
        case when i % 3 = 0 then null else now() end);
  end loop;
  insert into public.contacts(user_id, account_id, phone, name) values (other, other_acc, '+60139999999', 'Parent 1')
    returning id into contact;
  insert into public.conversations(user_id, account_id, contact_id, last_message_at) values (other, other_acc, contact, now());

  perform set_config('request.jwt.claim.sub', u::text, true);
  set local role authenticated;

  -- Newest first, 50 at a time: every chat exactly once, and none from the other account.
  loop
    select array_agg(r) into page
    from public.inbox_conversations('all', '{}', null, null, public.inbox_sort_at(last, 'all'), last.id, 50) r;
    exit when page is null;
    for i in 1..cardinality(page) loop
      if last.id is not null and public.inbox_sort_at(page[i], 'all') > public.inbox_sort_at(last, 'all') then
        raise exception 'all: out of order at %', cardinality(seen) + 1;
      end if;
      if page[i].id = any(seen) then raise exception 'all: % returned twice', page[i].id; end if;
      if page[i].account_id <> acc then raise exception 'all: another account''s chat leaked'; end if;
      seen := seen || page[i].id;
      last := page[i];
    end loop;
  end loop;
  if cardinality(seen) <> 120 then raise exception 'all: % chats paged, expected 120', cardinality(seen); end if;

  -- Waiting: oldest customer message first, paged forwards.
  seen := '{}'; last := null;
  loop
    select array_agg(r) into page from public.inbox_conversations('waiting', '{}', null, null,
      public.inbox_sort_at(last, 'waiting'), last.id, 15) r;
    exit when page is null;
    for i in 1..cardinality(page) loop
      if last.id is not null and page[i].last_inbound_at < last.last_inbound_at then raise exception 'waiting: out of order'; end if;
      seen := seen || page[i].id; last := page[i];
    end loop;
  end loop;
  if cardinality(seen) <> 40 then raise exception 'waiting: % chats, expected 40', cardinality(seen); end if;

  select count(*) into n from public.inbox_conversations('all', array[tag], null, null, null, null, 500);
  if n <> 12 then raise exception 'tag filter: % chats, expected 12', n; end if;
  -- "%" in a search is a character, not a wildcard.
  select count(*) into n from public.inbox_conversations('all', '{}', null, '100%', null, null, 500);
  if n <> 1 then raise exception 'search "100%%": % chats, expected 1', n; end if;
  select count(*) into n from public.inbox_conversations('all', '{}', null, '00120', null, null, 500);
  if n <> 1 then raise exception 'phone search: % chats, expected 1', n; end if;

  counts := public.inbox_conversation_counts();
  if counts->>'all' <> '120' or counts->>'unread' <> '30' or counts->>'waiting' <> '40' or counts->>'expiring' <> '0' then
    raise exception 'counts wrong: %', counts;
  end if;
  if public.inbox_conversation_counts(array[tag])->>'all' <> '12' then raise exception 'tag counts wrong'; end if;
  reset role;
end;
$$;
rollback;
