-- 120_agent_instructions
--
-- The owner's own tone and content instructions for WhatsApp replies, edited in
-- Academy → AI settings. The worker adds them after the fixed rules, which win.

alter table public.business_settings add column if not exists agent_instructions text
  check (char_length(agent_instructions) <= 4000);
notify pgrst, 'reload schema';
