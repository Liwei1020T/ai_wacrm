-- Art Sport structured business data (SPEC §7, §13). Members read through RLS;
-- every write goes through a server route that checks the admin role.
begin;

create table public.areas (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  code text not null check (btrim(code) <> ''),
  name text not null check (btrim(name) <> ''),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (id, account_id), unique (account_id, code)
);

create table public.venues (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  area_id uuid not null,
  name text not null check (btrim(name) <> ''),
  address text, maps_url text check (maps_url is null or maps_url ~ '^https://'),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (id, account_id),
  foreign key (area_id, account_id) references public.areas(id, account_id)
);

create table public.class_types (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  name text not null check (btrim(name) <> ''),
  description text,
  min_age int check (min_age between 1 and 99),
  max_age int check (max_age between 1 and 99),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  check (min_age is null or max_age is null or min_age <= max_age),
  unique (id, account_id)
);

create table public.pricing_plans (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  class_type_id uuid not null,
  venue_id uuid,
  amount numeric(10,2) not null check (amount >= 0),
  currency text not null default 'MYR' check (currency = 'MYR'),
  billing_cycle text not null check (btrim(billing_cycle) <> ''),
  effective_from date not null,
  effective_to date check (effective_to is null or effective_to >= effective_from),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  foreign key (class_type_id, account_id) references public.class_types(id, account_id),
  foreign key (venue_id, account_id) references public.venues(id, account_id)
);

create table public.schedules (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  venue_id uuid not null,
  class_type_id uuid not null,
  weekday int not null check (weekday between 0 and 6),
  start_time time not null,
  end_time time not null,
  trial_available boolean not null default false,
  active boolean not null default true,
  effective_from date not null default (now() at time zone 'Asia/Kuala_Lumpur')::date,
  effective_to date check (effective_to is null or effective_to >= effective_from),
  created_at timestamptz not null default now(),
  check (end_time > start_time),
  unique (id, account_id),
  foreign key (venue_id, account_id) references public.venues(id, account_id),
  foreign key (class_type_id, account_id) references public.class_types(id, account_id)
);

-- A dated session carries its own exception (cancelled, moved, other venue).
create table public.class_sessions (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  schedule_id uuid,
  local_date date not null,
  start_at timestamptz not null,
  end_at timestamptz not null,
  venue_id uuid not null,
  class_type_id uuid not null,
  status text not null default 'SCHEDULED' check (status in ('SCHEDULED', 'CANCELLED')),
  trial_available boolean not null default false,
  exception_reason text,
  revision int not null default 1,
  created_at timestamptz not null default now(),
  check (end_at > start_at),
  unique (id, account_id), unique (schedule_id, local_date),
  foreign key (schedule_id, account_id) references public.schedules(id, account_id),
  foreign key (venue_id, account_id) references public.venues(id, account_id),
  foreign key (class_type_id, account_id) references public.class_types(id, account_id)
);
create index class_sessions_upcoming_idx on public.class_sessions(account_id, start_at);

create table public.coaches (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  name text not null check (btrim(name) <> ''),
  phone text not null check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  notify_opt_in boolean not null default false,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (id, account_id), unique (account_id, phone)
);

create table public.coach_assignments (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  coach_id uuid not null,
  schedule_id uuid,
  session_id uuid,
  notify boolean not null default true,
  priority int not null default 1,
  created_at timestamptz not null default now(),
  check (num_nonnulls(schedule_id, session_id) = 1),
  unique nulls not distinct (coach_id, schedule_id, session_id),
  foreign key (coach_id, account_id) references public.coaches(id, account_id) on delete cascade,
  foreign key (schedule_id, account_id) references public.schedules(id, account_id) on delete cascade,
  foreign key (session_id, account_id) references public.class_sessions(id, account_id) on delete cascade
);

create table public.business_settings (
  account_id uuid primary key references public.accounts(id) on delete cascade,
  -- SPEC §9 wants AI for new conversations; it stays HUMAN until an admin signs off.
  new_conversation_mode text not null default 'HUMAN' check (new_conversation_mode in ('AI', 'HUMAN')),
  daily_ai_turn_limit int not null default 200 check (daily_ai_turn_limit between 0 and 100000),
  coach_template_name text,
  coach_template_language text not null default 'en_US'
);

create table public.action_items (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  kind text not null,
  ref_id uuid not null,
  detail text not null default '',
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid
);
create unique index action_items_open_idx on public.action_items(account_id, kind, ref_id) where resolved_at is null;

do $$
declare t text;
begin
  foreach t in array array['areas','venues','class_types','pricing_plans','schedules','class_sessions',
    'coaches','coach_assignments','business_settings','action_items'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for select using (is_account_member(account_id))', t || '_select', t);
    execute format('revoke insert, update, delete on public.%I from anon, authenticated', t);
  end loop;
end $$;

create function app_private.raise_action(p_account uuid, p_kind text, p_ref uuid, p_detail text)
returns void language sql set search_path = '' as $$
  insert into public.action_items(account_id, kind, ref_id, detail)
  values (p_account, p_kind, p_ref, p_detail)
  on conflict (account_id, kind, ref_id) where resolved_at is null do nothing;
$$;

-- Rolling generation; edited sessions and booked sessions are never rewritten.
create function public.generate_class_sessions(p_account_id uuid, p_days int default 60)
returns int language plpgsql security definer set search_path = '' as $$
declare
  today date := (now() at time zone 'Asia/Kuala_Lumpur')::date;
  made int;
begin
  insert into public.class_sessions
    (account_id, schedule_id, local_date, start_at, end_at, venue_id, class_type_id, trial_available)
  select s.account_id, s.id, d.day,
    (d.day + s.start_time) at time zone 'Asia/Kuala_Lumpur',
    (d.day + s.end_time) at time zone 'Asia/Kuala_Lumpur',
    s.venue_id, s.class_type_id, s.trial_available
  from public.schedules s
  cross join lateral (
    select today + i as day from generate_series(0, least(greatest(p_days, 0), 180)) i
  ) d
  where s.account_id = p_account_id and s.active
    and extract(dow from d.day) = s.weekday
    and d.day >= s.effective_from and (s.effective_to is null or d.day <= s.effective_to)
  on conflict (schedule_id, local_date) do nothing;
  get diagnostics made = row_count;
  return made;
end;
$$;
revoke all on function public.generate_class_sessions(uuid, int) from public, anon, authenticated;
grant execute on function public.generate_class_sessions(uuid, int) to service_role;
notify pgrst, 'reload schema';
commit;
