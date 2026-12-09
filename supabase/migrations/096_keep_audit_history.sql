-- Audit and history rows outlive the records they describe (review follow-up).
-- Before this, deleting a contact (Contacts page) cascaded through its conversations and erased
-- the ownership audit and the AI turn log (which also lowered today's AI turn count), and a
-- service-role delete of a booking or coach erased booking history and coach notices.
-- Deleting a whole account still removes everything: its own cascades run in the same statement.
begin;

-- Bookings and coaches with history cannot be deleted; staff cancel or deactivate them instead.
alter table public.booking_history
  drop constraint booking_history_booking_id_fkey,
  add constraint booking_history_booking_id_fkey foreign key (booking_id)
    references public.trial_bookings(id);
alter table public.coach_notifications
  drop constraint coach_notifications_booking_id_fkey,
  add constraint coach_notifications_booking_id_fkey foreign key (booking_id)
    references public.trial_bookings(id),
  drop constraint coach_notifications_coach_id_account_id_fkey,
  add constraint coach_notifications_coach_id_account_id_fkey foreign key (coach_id, account_id)
    references public.coaches(id, account_id);

-- A deleted contact's conversation keeps its audit trail and turn count, without the link.
alter table app_private.conversation_ownership_audit
  alter column conversation_id drop not null,
  drop constraint conversation_ownership_audit_conversation_id_fkey,
  add constraint conversation_ownership_audit_conversation_id_fkey foreign key (conversation_id)
    references public.conversations(id) on delete set null;
alter table app_private.ai_turn_log
  alter column conversation_id drop not null,
  drop constraint ai_turn_log_conversation_id_fkey,
  add constraint ai_turn_log_conversation_id_fkey foreign key (conversation_id)
    references public.conversations(id) on delete set null;

commit;
