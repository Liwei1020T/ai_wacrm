-- 126_inbox_drafts (owner decision, 12 December 2026)
--
-- The Inbox "draft a reply" button now uses the same model, rules and live data as the automatic replies,
-- so it needs no key of its own. A draft is a short-lived row in the test-question queue that names its
-- chat; the worker answers it and the web app deletes it once read.

begin;

alter table public.ai_test_questions
  add column if not exists conversation_id uuid references public.conversations(id) on delete cascade;

notify pgrst, 'reload schema';

commit;
