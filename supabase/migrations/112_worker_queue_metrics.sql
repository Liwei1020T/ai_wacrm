begin;

create function public.worker_queue_metrics()
returns jsonb language sql stable security definer set search_path = '' as $$
  with jobs as (
    select count(*) filter (where p.dead_lettered_at is not null) as dead,
      min(p.next_run_at) filter (where p.dead_lettered_at is null and c.handling_mode = 'AI') as oldest
    from app_private.conversation_pending p
    join public.conversations c on c.id = p.conversation_id
    where p.completed_revision < p.message_revision
  ), sends as (
    select min(o.created_at) filter (where o.status = 'PENDING') as oldest
    from app_private.ai_reply_outbox o
    where o.status = 'PENDING'
  ), unknowns as (
    select count(*) as total from public.action_items
    where resolved_at is null and kind in ('REPLY_UNKNOWN', 'NOTIFICATION_UNKNOWN')
  ), coach as (
    select min(n.created_at) as oldest from public.coach_notifications n where n.status = 'PENDING'
  )
  select jsonb_build_object(
    'deadLetterCount', jobs.dead, 'unknownDeliveryCount', unknowns.total,
    'oldestConversationSeconds', greatest(0, extract(epoch from (statement_timestamp() - jobs.oldest)))::integer,
    'oldestSendSeconds', greatest(0, extract(epoch from (statement_timestamp() - sends.oldest)))::integer,
    'oldestCoachSendSeconds', greatest(0, extract(epoch from (statement_timestamp() - coach.oldest)))::integer
  )
  from jobs cross join sends cross join unknowns cross join coach;
$$;
revoke all on function public.worker_queue_metrics() from public, anon, authenticated;
grant execute on function public.worker_queue_metrics() to service_role;
notify pgrst, 'reload schema';
commit;
