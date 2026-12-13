-- Rolled-back fixture: knowledge search finds English, Malay and Chinese questions, skips disabled
-- documents (099), admin test questions go PENDING -> PROCESSING -> DONE once, and only the
-- server or an admin can set the embeddings key (100).
begin;
do $$
declare u uuid := gen_random_uuid(); acc uuid; doc uuid; q public.ai_test_questions;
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
  if (select title from public.match_ai_knowledge_fts(acc, 'racket', 5) limit 1) <> 'Bring' then
    raise exception 'document title missing from search';
  end if;
  update public.ai_knowledge_documents set enabled = false where id = doc;
  if exists (select 1 from public.match_ai_knowledge_fts(acc, 'need to bring racket?', 5)) then
    raise exception 'disabled document was retrieved';
  end if;

  insert into public.ai_test_questions(account_id, created_by, question) values (acc, u, 'Old question');
  update public.ai_test_questions set created_at = now() - interval '11 minutes' where question = 'Old question';
  insert into public.ai_test_questions(account_id, created_by, question) values (acc, u, 'Do I bring a racket?');
  if exists(select from public.claim_ai_task(true)) then raise exception 'Draft queue consumed a test'; end if;
  select * into strict q from public.claim_ai_task(false);
  if q.question <> 'Do I bring a racket?' or q.status <> 'PROCESSING' then raise exception 'wrong claim: %', q; end if;
  if (select status from public.ai_test_questions where question = 'Old question') <> 'FAILED' then
    raise exception 'stale question not closed';
  end if;
  if exists (select 1 from public.claim_ai_test_question()) then raise exception 'question claimed twice'; end if;
  if not public.finish_ai_test_question(q.id, 'Yes, bring one.', null, '[{"title":"Bring"}]') then raise exception 'finish failed'; end if;
  if public.finish_ai_test_question(q.id, 'again', null, '[]') is not null then raise exception 'finished twice'; end if;
  if (select status from public.ai_test_questions where id = q.id) <> 'DONE' then raise exception 'not done'; end if;
  insert into public.ai_test_questions(account_id, created_by, question)
  select acc, u, 'filler ' || g from generate_series(1, 100 - (select count(*) from public.ai_test_questions where account_id = acc)) g;
  begin
    insert into public.ai_test_questions(account_id, created_by, question) values (acc, u, 'one too many');
    raise exception 'daily test limit not enforced';
  exception when raise_exception then
    if sqlerrm not like 'Test limit%' then raise; end if;
  end;
  -- Embeddings key (migration 100): refused without a server or admin identity.
  begin
    perform public.set_account_embeddings_key(acc, 'cipher');
    raise exception 'key set without an identity';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform public.set_account_embeddings_key(acc, 'cipher');
  if public.get_account_embeddings_key(acc) <> 'cipher' then raise exception 'key not stored'; end if;
  perform public.set_account_embeddings_key(acc, null);
  if public.get_account_embeddings_key(acc) is not null then raise exception 'key not removed'; end if;
  perform set_config('request.jwt.claims', '', true);
  if public.get_agent_test_context(acc) ? 'phone' and public.get_agent_test_context(acc)->>'phone' is not null then
    raise exception 'test context carries a phone';
  end if;
end $$;
rollback;
