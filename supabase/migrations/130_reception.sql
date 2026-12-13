begin;
-- Snapshot the batch before a subsequent inbound revision can replace its timestamps.
alter table app_private.conversation_pending add column claimed_for_reply timestamptz;
create function app_private.mark_claim() returns trigger language plpgsql set search_path='' as $$
begin
 if new.lease_token is not null and new.lease_token is distinct from old.lease_token then
   new.claimed_for_reply:=clock_timestamp();
 end if;
 return new;
end $$;
create trigger mark_claim before update of lease_token on app_private.conversation_pending
 for each row execute function app_private.mark_claim();

alter table app_private.ai_reply_outbox add column received_at timestamptz,
 add column due_at timestamptz, add column claimed_at timestamptz;
create function app_private.mark_batch() returns trigger language plpgsql set search_path='' as $$
begin
 select first_pending_at,next_run_at,claimed_for_reply into new.received_at,new.due_at,new.claimed_at
 from app_private.conversation_pending where conversation_id=new.conversation_id and message_revision=new.message_revision;
 return new;
end $$;
create trigger mark_batch before insert on app_private.ai_reply_outbox for each row execute function app_private.mark_batch();

alter table public.agent_attempts add column total_ms bigint, add column debounce_ms bigint,
 add column worker_wait_ms bigint, add column transport_ms bigint,
 add column receipt_ms bigint, add column receipt_status text, add column first_reply boolean,
 add column review_flags text[];
create index agent_attempts_thread on public.agent_attempts(conversation_id,revision,purpose);

create or replace function app_private.track_dispatch() returns trigger language plpgsql set search_path='' as $$
declare t timestamptz:=clock_timestamp();
begin
 if new.status='PROCESSING' then new.dispatch_started_at:=t; end if;
 if old.status='SENT' and new.status in ('DELIVERED','FAILED') then
   update public.agent_attempts set receipt_ms=extract(epoch from t-new.received_at)*1000,receipt_status=new.status
    where account_id=new.account_id and conversation_id=new.conversation_id and revision=new.message_revision
     and purpose='dispatch' and result='SENT';
 end if;
 if old.status='PROCESSING' and new.status in ('SENT','UNKNOWN','FAILED') then
  insert into public.agent_attempts(account_id,conversation_id,revision,purpose,result,elapsed_ms,context_ms,policy,
   total_ms,debounce_ms,worker_wait_ms,transport_ms,first_reply,review_flags)
  values(new.account_id,new.conversation_id,new.message_revision,'dispatch',new.status,
   least(2147483647,extract(epoch from t-new.created_at)*1000),
   least(2147483647,extract(epoch from new.dispatch_started_at-new.created_at)*1000),'v3',
   extract(epoch from t-new.received_at)*1000,extract(epoch from new.due_at-new.received_at)*1000,
   extract(epoch from new.claimed_at-new.due_at)*1000,extract(epoch from t-new.dispatch_started_at)*1000,
   not exists(select from app_private.ai_reply_outbox prev where prev.conversation_id=new.conversation_id
    and prev.id<>new.id and prev.status in ('SENT','DELIVERED')),
   array_remove(array[
    case when length(new.reply_text)>1200 then 'Long reply' end,
    case when exists(select from (select prev.reply_text from app_private.ai_reply_outbox prev
      where prev.conversation_id=new.conversation_id and prev.id<>new.id and prev.status in ('SENT','DELIVERED')
      order by prev.created_at desc limit 1) last_reply where trim(last_reply.reply_text)=trim(new.reply_text))
      then 'Repeated reply' end,
    case when new.reply_text ~* '(sessionId|studentId|REQUEST_HANDOFF|PROPOSE_BOOKING|system prompt)' then 'Check internal wording' end
   ],null));
 end if;
 return new;
exception when others then return new;
end $$;

-- Retrieve evidence independently of the short model window. No additional copies of customer text.
alter function public.get_agent_context(uuid) set schema app_private;
revoke all on function app_private.get_agent_context(uuid) from public,anon,authenticated,service_role;
create function public.get_agent_context(p_conversation_id uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 select app_private.get_agent_context(c.id) || jsonb_build_object('familyHistory',(
  with evidence as materialized (
   select m.id,m.created_at as at,left(m.content_text,500) as words from public.messages m
   where m.conversation_id=c.id and m.sender_type='customer' and m.content_type='text'
    and m.content_text ~* '(哥哥|姐姐|弟弟|妹妹|儿子|女儿|孩子|岁|初学|改成|换成|prefer|instead|years? old|daughter|son\M|sibling|beginner|tahun|anak|adik|kakak|abang|tukar|my youngest|my eldest)'
  ), mentions as (
   select e.id,e.at,lower(substring(trim(part) from '(?i)^(?:我家|我的|我)?(哥哥|姐姐|弟弟|妹妹|大儿子|小女儿|adik|abang|kakak|my youngest|my eldest)')) as title,
     field
   from evidence e cross join lateral regexp_split_to_table(e.words,E'[，,。;；\\n]') part
   join (values ('age','岁|tahun|years? old'),('time','星期|周|礼拜|saturday|sunday|sabtu|ahad'),
     ('area','北海|大山脚|bukit mertajam|butterworth|bukit jambul'),('level','初学|beginner|pemula'))
     criteria(field,pattern) on part ~* pattern
   where part !~ '[?？]'
  ), retained as (
   (select id from evidence order by at desc,id desc limit 20)
   union
   (select distinct on(title,field) id from mentions where title is not null order by title,field,at desc,id desc)
  )
  select jsonb_agg(jsonb_build_object('words',words,'at',at) order by at,id)
   from evidence join retained using(id)))
 from public.conversations c where c.id=p_conversation_id
$$;
revoke all on function public.get_agent_context(uuid) from public,anon,authenticated;
grant execute on function public.get_agent_context(uuid) to service_role;

-- Keep the model's internal brief separate from customer memory and public messages.
alter table public.agent_attempts add column staff_brief text, add column handoff_version bigint;
alter function public.apply_agent_turn(uuid,uuid,bigint,jsonb) set schema app_private;
revoke all on function app_private.apply_agent_turn(uuid,uuid,bigint,jsonb) from public,anon,authenticated,service_role;
create function public.apply_agent_turn(p_conversation_id uuid,p_lease_token uuid,p_message_revision bigint,p_turn jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 if not app_private.apply_agent_turn(p_conversation_id,p_lease_token,p_message_revision,p_turn) then return false; end if;
 if p_turn->>'handoff' is not null then
  update public.agent_attempts a set staff_brief=left(p_turn->>'staffBrief',500),handoff_version=c.ownership_version
   from public.conversations c where c.id=p_conversation_id and a.conversation_id=c.id and a.account_id=c.account_id
    and a.revision=p_message_revision and a.purpose='decision' and a.result='handoff' and a.handoff_version is null;
 end if;
 return true;
end $$;
revoke all on function public.apply_agent_turn(uuid,uuid,bigint,jsonb) from public,anon,authenticated;
grant execute on function public.apply_agent_turn(uuid,uuid,bigint,jsonb) to service_role;

create table public.reply_reviews (
 id bigint generated always as identity primary key,
 account_id uuid not null references public.accounts on delete cascade,
 attempt_id bigint not null references public.agent_attempts on delete cascade,
 reviewer uuid default auth.uid() not null,
 created_at timestamptz default now() not null,
 example_question text check(length(example_question)<=500),
 category text not null check(category in ('Correct','Facts','Understanding','Booking','Memory','Tone','Progress','Critical','Handoff')),
 correction text not null check(length(correction)<=600 and (category='Correct' or length(trim(correction))>0))
);
create index on public.reply_reviews(attempt_id, id desc);
alter table public.reply_reviews enable row level security;
revoke all on public.reply_reviews from public,anon,authenticated;
grant select,insert(example_question,category,correction,account_id,attempt_id) on public.reply_reviews to authenticated;
create policy review_read on public.reply_reviews for select to authenticated using(public.is_account_member(account_id,'admin'));
create policy review_write on public.reply_reviews for insert to authenticated with check(
 public.is_account_member(account_id,'admin') and reviewer=auth.uid() and exists(
 select from public.agent_attempts a where a.id=attempt_id and a.account_id=reply_reviews.account_id
 and ((category<>'Handoff' and a.purpose='dispatch' and a.result='SENT') or (category='Handoff' and a.purpose='decision' and a.result='handoff'))));

create function public.reception_detail(p_conversation uuid, p_attempt bigint default null)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('reason',c.handoff_reason,'students',ctx->'students','bookings',ctx->'bookings',
  'memory',ctx->'memory','draft',ctx->'draft','familyHistory',ctx->'familyHistory',
  'brief',a.staff_brief,'attempt',a.id,'reply',o.reply_text,'notes',(select jsonb_agg(r.correction order by r.id desc)
    from public.reply_reviews r where r.attempt_id=a.id and r.account_id=c.account_id and r.category='Handoff'),
  'messages',(select jsonb_agg(x order by x.at) from (
    select m.id,m.created_at as at,m.sender_type as actor,left(m.content_text,600) as words
    from public.messages m where m.conversation_id=c.id and m.content_type='text'
     and (m.sender_type='customer' or (m.sender_type in ('agent','bot') and m.status in ('sent','read','delivered')))
     and m.created_at<=coalesce(o.created_at,now()) order by m.created_at desc limit 10) x))
 from public.conversations c
 cross join lateral public.get_agent_context(c.id) ctx
 left join lateral (select * from public.agent_attempts t where t.conversation_id=c.id and t.account_id=c.account_id
  and case when p_attempt is null then t.handoff_version=c.ownership_version and t.purpose='decision' and t.result='handoff'
   else t.id=p_attempt end order by t.id desc limit 1) a on true
 left join app_private.ai_reply_outbox o on o.conversation_id=c.id and o.message_revision=a.revision and o.account_id=c.account_id
 where c.id=p_conversation and public.is_account_member(c.account_id,'admin')
$$;
revoke all on function public.reception_detail(uuid,bigint) from public,anon;
grant execute on function public.reception_detail(uuid,bigint) to authenticated;

-- Daily counts use the latest review per reply, not the number of edits.
create function public.reception_trends(p_account uuid) returns table(
 day date, sent bigint, failed bigint, reviewed bigint, corrections bigint, critical bigint, p95_ms bigint)
language sql stable security definer set search_path='' as $$
 select (a.created_at at time zone 'Asia/Kuala_Lumpur')::date,
  count(*) filter(where a.result='SENT'),count(*) filter(where a.result in ('FAILED','UNKNOWN') or a.receipt_status='FAILED'),
  count(r.category),count(*) filter(where r.category<>'Correct'),count(*) filter(where r.category='Critical'),
  percentile_disc(0.95) within group(order by a.total_ms) filter(where a.result='SENT')
 from public.agent_attempts a left join lateral (
   select rr.category from public.reply_reviews rr where rr.account_id=p_account and rr.attempt_id=a.id
   order by rr.id desc limit 1) r on true
 where a.account_id=p_account and public.is_account_member(p_account,'admin') and a.purpose='dispatch'
  and a.created_at>=(((now() at time zone 'Asia/Kuala_Lumpur')::date-29)::timestamp at time zone 'Asia/Kuala_Lumpur')
 group by 1 order by 1 desc
$$;
revoke all on function public.reception_trends(uuid) from public,anon;
grant execute on function public.reception_trends(uuid) to authenticated;

create function public.reception_conversion(p_account uuid) returns jsonb language sql stable security definer set search_path='' as $$
 with cohort as (
 select c.contact_id,min(a.created_at) as since from public.agent_attempts a join public.conversations c on c.id=a.conversation_id
 where a.account_id=p_account and c.account_id=p_account and a.purpose='auto' and a.created_at>=now()-interval '30 days'
 and c.contact_id is not null group by c.contact_id)
 select jsonb_build_object('contacts',count(*),'booked',count(*) filter(where exists(
 select from public.students s join public.trial_bookings b on s.id=b.student_id where s.contact_id=cohort.contact_id
 and s.account_id=p_account and b.account_id=p_account and b.created_at>=since and b.status in ('CONFIRMED','COMPLETED'))))
 from cohort having public.is_account_member(p_account,'admin')
$$;
revoke all on function public.reception_conversion(uuid) from public,anon;
grant execute on function public.reception_conversion(uuid) to authenticated;
commit;
