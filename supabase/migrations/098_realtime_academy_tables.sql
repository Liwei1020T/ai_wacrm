-- Trials, Academy and Contacts pages refresh live (src/hooks/use-table-refresh.ts).
-- Realtime applies each table's account-member SELECT policy to every subscriber.
begin;
do $$
declare t text;
begin
  foreach t in array array['trial_bookings', 'action_items', 'coach_notifications', 'students', 'class_sessions',
    'schedules', 'coaches', 'coach_assignments', 'areas', 'venues', 'class_types', 'pricing_plans', 'contacts']
  loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
commit;
