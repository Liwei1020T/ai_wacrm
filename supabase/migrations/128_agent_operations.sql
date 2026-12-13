begin;
alter table public.students
  add column preferred_area text check (length(preferred_area)<=100),
  add column preferred_time text check (length(preferred_time)<=120),
  add column preference_updated_at timestamptz;
create function app_private.student_preference_date() returns trigger language plpgsql set search_path='' as $$
begin
 if (new.preferred_area,new.preferred_time) is distinct from (old.preferred_area,old.preferred_time)
 then new.preference_updated_at:=clock_timestamp(); end if;
 return new;
end $$;
create trigger preference_date before insert or update of preferred_area,preferred_time on public.students
 for each row execute function app_private.student_preference_date();

alter table public.business_settings add column fallback_model text;
alter table public.ai_test_questions add column draft_version text;
alter policy ai_test_questions_select on public.ai_test_questions
 using (public.is_account_member(account_id) and (conversation_id is null or created_by=auth.uid()));
alter policy ai_test_questions_insert on public.ai_test_questions with check (
 public.is_account_member(account_id,'admin') and created_by=auth.uid() and status='PENDING'
 and reply is null and handoff is null and sources='[]' and claimed_at is null
 and answered_at is null and conversation_id is null and draft_version is null);

create table public.agent_attempts (
 id bigint generated always as identity primary key,
 account_id uuid not null references public.accounts(id) on delete cascade,
 conversation_id uuid references public.conversations(id) on delete cascade,
 revision bigint, purpose text not null, result text not null,
 elapsed_ms integer not null, context_ms integer, search_ms integer, model_ms integer,
 requested_model text, reported_model text, provider text, tokens integer, policy text not null,
 created_at timestamptz not null default now()
);
create index on public.agent_attempts(account_id,created_at desc);
alter table public.agent_attempts enable row level security;
revoke all on public.agent_attempts from anon, authenticated;
grant select on public.agent_attempts to authenticated;
grant insert,select on public.agent_attempts to service_role;
create policy read_attempts on public.agent_attempts for select to authenticated
 using(public.is_account_member(account_id,'admin'));

alter table app_private.ai_reply_outbox add column dispatch_started_at timestamptz;
create function app_private.track_dispatch() returns trigger language plpgsql set search_path='' as $$
begin
 if new.status='PROCESSING' then new.dispatch_started_at:=clock_timestamp(); end if;
 if old.status='PROCESSING' and new.status in ('SENT','UNKNOWN','FAILED') then
   insert into public.agent_attempts(account_id,conversation_id,revision,purpose,result,elapsed_ms,context_ms,policy)
   values(new.account_id,new.conversation_id,new.message_revision,'dispatch',new.status,
     least(2147483647,extract(epoch from clock_timestamp()-new.created_at)*1000),
     least(2147483647,extract(epoch from new.dispatch_started_at-new.created_at)*1000),'v1');
 end if;
 return new;
exception when others then return new;
end $$;
create trigger track_dispatch before update of status on app_private.ai_reply_outbox
for each row execute function app_private.track_dispatch();

create function public.agent_lease_valid(p_conversation_id uuid,p_lease_token uuid,p_message_revision bigint)
returns boolean language sql security definer set search_path='' as $$
 select exists(select from app_private.conversation_pending p join public.conversations c on c.id=p.conversation_id
 where p.conversation_id=p_conversation_id and p.lease_token=p_lease_token and p.message_revision=p_message_revision
 and p.lease_until>clock_timestamp() and c.handling_mode='AI' and c.status<>'closed');
$$;
revoke all on function public.agent_lease_valid(uuid,uuid,bigint) from public,anon,authenticated;
grant execute on function public.agent_lease_valid(uuid,uuid,bigint) to service_role;
create or replace function public.get_agent_context(p_conversation_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'today', (now() at time zone 'Asia/Kuala_Lumpur')::date,
    'phone', coalesce(nullif(ct.phone, ''), case when w.chat_id like '%@c.us' then '+' || split_part(w.chat_id, '@', 1) end),
    'staffHistory', (select jsonb_agg(x order by x.sent_time) from (
      select msg.created_at as sent_time, left(msg.content_text, 400) as words
      from public.messages msg where msg.conversation_id = c.id and msg.sender_type = 'agent'
      and msg.status in ('sent','delivered','read') and msg.content_type = 'text' and msg.created_at > now() - interval '30 days'
      order by msg.created_at desc limit 3) x),
    'memory', (select jsonb_build_object('language', m.language, 'interest', m.interest)
      from app_private.customer_memories m where m.contact_id = ct.id),
    'students', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'age', s.age,
        'enrolled', s.enrolled, 'preferredArea', s.preferred_area,
        'preferredTime', s.preferred_time, 'preferenceUpdated', s.preference_updated_at)) from public.students s where s.contact_id = ct.id and s.account_id = c.account_id), '[]'),
    'bookings', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'revision', b.revision, 'status', b.status,
        'endAt', cs.end_at, 'student', s.name, 'sessionId', b.session_id, 'startAt', to_char(cs.start_at at time zone 'Asia/Kuala_Lumpur', 'YYYY-MM-DD"T"HH24:MI:SS"+08:00"'), 'class', k.name, 'venue', v.name))
      from public.trial_bookings b
      join public.students s on s.id = b.student_id and s.contact_id = ct.id
      join public.class_sessions cs on cs.id = b.session_id
      join public.class_types k on k.id = cs.class_type_id
      join public.venues v on v.id = cs.venue_id
      where b.account_id = c.account_id), '[]'),
    'draft', (select jsonb_build_object('action', d.action_type, 'status', d.status, 'fields', d.fields)
      from app_private.booking_drafts d where d.conversation_id = c.id
        and d.status in ('COLLECTING', 'AWAITING_CONFIRMATION') and d.expires_at > now()),
    'confirmationTemplate', (select s.trial_confirmation_template from public.business_settings s where s.account_id = c.account_id),
    'sessions', coalesce((select jsonb_agg(x order by x->>'startAt') from (
      select jsonb_build_object('id', cs.id, 'startAt', to_char(cs.start_at at time zone 'Asia/Kuala_Lumpur', 'YYYY-MM-DD"T"HH24:MI:SS"+08:00"'), 'endAt', to_char(cs.end_at at time zone 'Asia/Kuala_Lumpur', 'YYYY-MM-DD"T"HH24:MI:SS"+08:00"'), 'class', k.name,
        'minAge', k.min_age, 'maxAge', k.max_age, 'venue', v.name, 'area', a.name, 'address', v.address, 'maps', v.maps_url,
        -- Shown to the parent in the confirmed-booking message (owner decision 2026-12-09); the worker hides it from the model.
        'coach', (select jsonb_build_object('name', co.name, 'phone', co.phone)
          from public.coach_assignments ca join public.coaches co on co.id = ca.coach_id and co.active
          where ca.session_id = cs.id or (ca.session_id is null and ca.schedule_id = cs.schedule_id)
          order by ca.session_id is not null desc, ca.priority, co.name limit 1)) as x
      from public.class_sessions cs
      join public.class_types k on k.id = cs.class_type_id and k.active
      join public.venues v on v.id = cs.venue_id and v.active
      join public.areas a on a.id = v.area_id and a.active
      where cs.account_id = c.account_id and cs.status = 'SCHEDULED' and cs.trial_available
        and cs.start_at > now() and cs.start_at < now() + case when exists (
          select from (select m.content_text from public.messages m
            where m.conversation_id=c.id and m.sender_type='customer'
            order by m.created_at desc limit 5) recent
          where recent.content_text ~* '(下个?月|下下周|[0-9]{1,2}月[0-9]{1,2}|[0-9]{1,2}[/.-][0-9]{1,2}[/.-][0-9]{2,4}|[0-9]{4}-[0-9]{2}-[0-9]{2}|next month|bulan (depan|hadapan)|[3-9] *(weeks?|minggu|周)|[0-9]{1,2} +(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)|\m(january|february|march|april|may|june|july|august|september|october|november|december) +[0-9])'
        ) or exists (
          select from app_private.booking_drafts d where d.conversation_id=c.id
          and d.status in ('COLLECTING','AWAITING_CONFIRMATION') and d.expires_at>now()
          and d.fields ? 'sessionId'
        ) then interval '60 days' else interval '21 days' end
      order by cs.start_at limit 1800) rows), '[]'),
    'pricing', coalesce((select jsonb_agg(jsonb_build_object('class', k.name, 'venue', v.name, 'amount', p.amount,
        'currency', p.currency, 'cycle', p.billing_cycle))
      from public.pricing_plans p
      join public.class_types k on k.id = p.class_type_id
      left join public.venues v on v.id = p.venue_id
      where p.account_id = c.account_id and p.active
        and p.effective_from <= (now() at time zone 'Asia/Kuala_Lumpur')::date
        and (p.effective_to is null or p.effective_to >= (now() at time zone 'Asia/Kuala_Lumpur')::date)), '[]'),
    'accountId', c.account_id
  )
  from public.conversations c
  join public.contacts ct on ct.id = c.contact_id and ct.account_id = c.account_id
  left join app_private.waha_contacts w on w.contact_id = ct.id
  where c.id = p_conversation_id;
$$;

create or replace function public.get_agent_test_context(p_account_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'today', (now() at time zone 'Asia/Kuala_Lumpur')::date,
    'phone', null, 'memory', null, 'students', '[]'::jsonb, 'bookings', '[]'::jsonb, 'draft', null,
    'sessions', coalesce((select jsonb_agg(x order by x->>'startAt') from (
      select jsonb_build_object('id', cs.id, 'startAt', to_char(cs.start_at at time zone 'Asia/Kuala_Lumpur', 'YYYY-MM-DD"T"HH24:MI:SS"+08:00"'), 'endAt', to_char(cs.end_at at time zone 'Asia/Kuala_Lumpur', 'YYYY-MM-DD"T"HH24:MI:SS"+08:00"'), 'class', k.name,
        'minAge', k.min_age, 'maxAge', k.max_age, 'venue', v.name, 'area', a.name, 'address', v.address, 'maps', v.maps_url,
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
        and cs.start_at > now() and cs.start_at < now() + interval '60 days'
      order by cs.start_at limit 1800) rows), '[]'),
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

notify pgrst,'reload schema';
commit;
