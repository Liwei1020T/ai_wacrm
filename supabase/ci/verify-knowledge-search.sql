-- Rolled-back fixture: knowledge search finds English, Malay and Chinese questions.
begin;
do $$
declare u uuid := gen_random_uuid(); acc uuid; doc uuid;
begin
  insert into auth.users(id, email, raw_app_meta_data) values (u, u || '@example.invalid', '{"invite_exempt":true}');
  select account_id into strict acc from public.profiles where user_id = u;
  insert into public.ai_knowledge_documents(account_id, title, content) values (acc, 'Bring', 'x') returning id into doc;
  insert into public.ai_knowledge_chunks(document_id, account_id, content) values
    (doc, acc, 'Bring a badminton racket and covered sports shoes. Bawa raket dan kasut sukan. 请带羽毛球拍和运动鞋。'),
    (doc, acc, 'Parking is available next to the hall.');
  if (select content from public.match_ai_knowledge_fts(acc, 'need to bring racket?', 5) limit 1) not like 'Bring%' then
    raise exception 'English question missed';
  end if;
  if not exists (select 1 from public.match_ai_knowledge_fts(acc, 'perlu bawa raket?', 5)) then
    raise exception 'Malay question missed';
  end if;
  if (select content from public.match_ai_knowledge_fts(acc, '试课要带球拍吗', 5) limit 1) not like 'Bring%' then
    raise exception 'Chinese question missed';
  end if;
  if exists (select 1 from public.match_ai_knowledge_fts(acc, '你好', 5)) then
    raise exception 'Unrelated Chinese matched';
  end if;
end $$;
rollback;
