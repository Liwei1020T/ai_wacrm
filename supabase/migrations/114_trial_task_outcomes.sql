begin;

create table app_private.trial_task_updates (
  id bigint generated always as identity primary key,
  action_id uuid not null references public.action_items(id) on delete cascade,
  actor_id uuid not null,
  outcome text not null check (outcome in ('CONTACTED', 'DELIVERED', 'FOLLOW_UP')),
  note text check (char_length(note) <= 500),
  created_at timestamptz not null
);
create index trial_task_updates_action_idx on app_private.trial_task_updates(action_id, id desc);
alter table app_private.trial_task_updates enable row level security;
revoke all on app_private.trial_task_updates from public, anon, authenticated;

create function public.record_trial_task_outcome(
  p_account_id uuid, p_actor_id uuid, p_action_id uuid, p_outcome text, p_note text
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  recorded_at timestamptz;
begin
  perform app_private.require_admin(p_account_id, p_actor_id);
  perform 1 from public.action_items a
  where a.id = p_action_id and a.account_id = p_account_id and a.resolved_at is null
    and (a.kind = 'TRIAL_REMINDER_MANUAL' or a.kind like 'NOTIFICATION_%' or a.kind like 'REPLY_%')
  for update;
  if not found then raise exception 'OPEN_TRIAL_TASK_NOT_FOUND' using errcode = 'P0002'; end if;

  recorded_at := clock_timestamp();
  insert into app_private.trial_task_updates(action_id, actor_id, outcome, note, created_at)
  values (p_action_id, p_actor_id, p_outcome, nullif(btrim(p_note), ''), recorded_at);

  if p_outcome <> 'FOLLOW_UP' then
    update public.action_items
    set resolved_at = recorded_at, resolved_by = p_actor_id
    where id = p_action_id and account_id = p_account_id;
  end if;
end;
$$;
revoke all on function public.record_trial_task_outcome(uuid, uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.record_trial_task_outcome(uuid, uuid, uuid, text, text) to service_role;

drop function public.trial_workbench(uuid, text, int);

create function public.trial_workbench(p_account_id uuid, p_category text, p_page int)
returns table (
  id text, category text, kind text, detail text, happened_at timestamptz,
  booking_id uuid, reference text, student text, conversation_id uuid,
  resolved_at timestamptz, resolved_by text, action_id uuid, outcome text, note text
)
language sql stable security definer set search_path = '' as $$
  with action_tasks as (
    select a.id::text as id, case
        when a.kind = 'COACH_UNASSIGNED' then 'coach'
        when a.kind = 'TRIAL_REMINDER_MANUAL' then 'reminder'
        when a.kind like 'NOTIFICATION_%' or a.kind like 'REPLY_%' then 'delivery'
        else 'other'
      end as category, a.kind, a.detail, a.created_at, a.resolved_at, a.resolved_by, a.id as action_id,
      coalesce(n.booking_id, tr.booking_id, b.id) as booking_id,
      coalesce(o.conversation_id, c.id) as conversation_id
    from public.action_items a
    left join public.coach_notifications n
      on a.kind like 'NOTIFICATION_%' and n.id = a.ref_id and n.account_id = a.account_id
    left join app_private.ai_reply_outbox o
      on a.kind like 'REPLY_%' and o.id = a.ref_id and o.account_id = a.account_id
    left join app_private.trial_reminders tr on tr.outbox_id = o.id
    left join public.trial_bookings b
      on a.kind in ('COACH_UNASSIGNED', 'TRIAL_REMINDER_MANUAL') and b.id = a.ref_id and b.account_id = a.account_id
    left join public.conversations c
      on a.kind in ('HANDOFF', 'BOOKING_FAILED', 'RESULT_PENDING') and c.id = a.ref_id and c.account_id = a.account_id
    where a.account_id = p_account_id
      and (a.resolved_at is not null or a.kind not in ('COACH_UNASSIGNED', 'TRIAL_REMINDER_MANUAL') or b.status = 'CONFIRMED')
  ), tasks as (
    select t.*, latest.outcome, latest.note
    from action_tasks t
    left join lateral (
      select u.outcome, u.note
      from app_private.trial_task_updates u
      where u.action_id = t.action_id
        and (t.resolved_at is null or u.created_at = t.resolved_at)
      order by u.id desc limit 1
    ) latest on true
    union all
    select 'task-update:' || u.id, t.category, t.kind, t.detail, u.created_at,
      u.created_at, u.actor_id, t.action_id, t.booking_id, t.conversation_id, u.outcome, u.note
    from app_private.trial_task_updates u
    join action_tasks t on t.action_id = u.action_id
    where p_category = 'history' and u.outcome = 'FOLLOW_UP'
    union all
    select 'attendance:' || b.id, 'attendance', 'ATTENDANCE_PENDING', '', cs.end_at,
      null, null, null, b.id, b.conversation_id, null, null
    from public.trial_bookings b
    join public.class_sessions cs on cs.id = b.session_id and cs.account_id = b.account_id
    where b.account_id = p_account_id and b.status = 'CONFIRMED'
      and cs.status = 'SCHEDULED' and cs.end_at <= statement_timestamp()
    union all
    select 'attendance-history:' || h.id, 'attendance', h.action, coalesce(h.reason, ''),
      h.created_at, h.created_at, h.actor_id, null, h.booking_id, null, null, null
    from public.booking_history h
    where h.account_id = p_account_id and h.action in ('COMPLETE', 'NO_SHOW')
  )
  select t.id, t.category, t.kind, t.detail, t.created_at, b.id, b.reference, s.name,
    coalesce(t.conversation_id, b.conversation_id, recent.id),
    t.resolved_at, coalesce(nullif(actor.full_name, ''), case when t.resolved_by is not null then 'Staff member' end), t.action_id, t.outcome, t.note
  from tasks t
  left join public.trial_bookings b on b.id = t.booking_id and b.account_id = p_account_id
  left join public.students s on s.id = b.student_id and s.account_id = b.account_id
  left join public.profiles actor on actor.user_id = t.resolved_by and actor.account_id = p_account_id
  left join lateral (
    select c.id from public.conversations c
    where c.account_id = p_account_id and c.contact_id = s.contact_id
    order by c.last_message_at desc nulls last, c.id limit 1
  ) recent on t.conversation_id is null and b.conversation_id is null
  where case when p_category = 'history' then t.resolved_at is not null
    else t.resolved_at is null and (p_category = 'all' or p_category = t.category) end
  order by coalesce(t.resolved_at, t.created_at) desc, t.id desc
  limit 26 offset (greatest(p_page, 0)::bigint * 25);
$$;
revoke all on function public.trial_workbench(uuid, text, int) from public, anon, authenticated;
grant execute on function public.trial_workbench(uuid, text, int) to service_role;

notify pgrst, 'reload schema';
commit;
