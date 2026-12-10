-- Reply model picked by an admin in Academy → AI settings. Null model = Hermes's configured default.
-- The worker sends provider and model with each Hermes request; Hermes holds the provider keys.
begin;
alter table public.business_settings
  add column if not exists agent_provider text check (agent_provider in ('deepseek', 'opencode-go')),
  add column if not exists agent_model text check (agent_model ~ '^[A-Za-z0-9._:/-]{1,100}$');
commit;
