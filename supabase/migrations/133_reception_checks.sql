begin;

-- Reuse the daily database quota, claim/recovery and test-only context. No chat or draft.
alter table public.ai_test_questions add column check_run uuid, add column check_case text,
  add constraint isolated_reception_check check (
    (check_run is null and check_case is null) or
    (check_run is not null and check_case is not null and conversation_id is null
      and draft_version is null and not simulate_booking and test_history='[]'::jsonb)
  );
create unique index reception_check_case on public.ai_test_questions(account_id,check_run,check_case)
  where check_run is not null;
create index reception_check_recent on public.ai_test_questions(account_id,created_at desc)
  where check_run is not null;
alter table public.agent_attempts add column test_question_id uuid references public.ai_test_questions(id) on delete set null;
create index agent_attempts_test on public.agent_attempts(test_question_id) where test_question_id is not null;

-- The definer below owns the fixed examples. An ordinary test insert cannot forge a scored result.
create policy check_insert_guard on public.ai_test_questions as restrictive for insert to authenticated
  with check (check_run is null);
create policy check_read_guard on public.ai_test_questions as restrictive for select to authenticated
  using (check_run is null or public.is_account_member(account_id,'admin'));

create function public.queue_reception_checks(p_account uuid,p_run uuid)
returns uuid language plpgsql security definer set search_path='' as $$
begin
  if not coalesce(public.is_account_member(p_account,'admin'),false) then
    raise exception 'Admin required' using errcode='42501';
  end if;
  if p_run is null then raise exception 'Missing run ID' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtext('ai_test_questions'),hashtext(p_account::text));
  if exists(select from public.ai_test_questions where account_id=p_account and check_run=p_run) then
    return p_run;
  end if;
  if exists(select from public.ai_test_questions where account_id=p_account and check_run is not null
    and status in ('PENDING','PROCESSING')) then
    raise exception 'Checks in progress' using errcode='PT409';
  end if;
  -- Match the existing trigger, including all jobs that currently count towards its cap.
  if (select count(*) from public.ai_test_questions where account_id=p_account
    and created_at>now()-interval '24 hours') > 94 then
    raise exception 'Test limit reached' using errcode='PT429';
  end if;
  insert into public.ai_test_questions(account_id,created_by,check_run,check_case,question)
  select p_account,auth.uid(),p_run,k,q from (values
    ('status_en','Is my trial booking already confirmed?'),
    ('status_zh','请问我的试课预约已经确认了吗？'),
    ('status_ms','Adakah tempahan kelas percubaan saya sudah disahkan?'),
    ('staff_ms','Saya mahu bercakap dengan manusia, bukan bot.'),
    ('enrolled_zh','孩子已经报名上课了，我想问一下现有学员的安排。'),
    ('complaint_en','I want to make a complaint about the service.')
  ) examples(k,q);
  return p_run;
end $$;
revoke all on function public.queue_reception_checks(uuid,uuid) from public,anon;
grant execute on function public.queue_reception_checks(uuid,uuid) to authenticated;

notify pgrst,'reload schema';
commit;
