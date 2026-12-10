# Checklist

## Standing goal

Keep advancing SPEC v4.0.1 Phases 1–4 until every [QA matrix](docs/qa-matrix.md) row is LOCAL or verified live. Each round: pick the highest-risk open row, fix it, run `tsc`, `vitest`, `eslint` and `scripts/verify-clean-migrations.sh`, update the matrix and `docs/implementation-status.md`. Never claim a gate that was not run. WAHA is connected to the owner's personal WhatsApp: protect it (allow-list, pacing) before any new automation.

## Phase 0

See [implementation status](docs/implementation-status.md) for evidence and phase gates.

- [x] Verify workspace boundaries and read SPEC v4.0.1.
- [x] Clear the obsolete working trees and retire the authorized Docker services.
- [x] Pin and audit clean upstream wacrm.
- [x] Start isolated Supabase, apply and verify migrations, and sign in to wacrm.
- [x] Verify the private Hermes API and WAHA API using local probe keys.
- [ ] Exercise a real model turn in the dedicated Hermes support profile.
- [ ] Verify the official Cloud API test number, callback and messages end to end.
- [ ] Pair an independent WAHA test number and verify messages end to end.
- [ ] Record the Phase 0 exit evidence once external checks resume.

## Phase 1 local development

The user authorized local Phase 1 work while Phase 0 external acceptance is pending.

- [x] Verify atomic CRM message and inbound event persistence.
- [x] Move webhook acknowledgement behind the durable commit in the source and verify against the local database and route tests.
- [x] Rebuild the local app image and verify local signed envelope ingress end to end.
- [x] Implement and verify PostgreSQL job claims, debounce, recovery and Outbox.
- [x] Implement and verify ownership and handoff fencing.
- [ ] Verify isolated Meta and WAHA routing and Hermes session and tool boundaries with real accounts.

## Phases 2–4 (local)

- [x] Academy data, admin pages, booking transactions and coach notifications.
- [x] Notion read-only sync with review and publish (fixtures only).
- [x] Proposal, confirmation, reschedule/cancel, memory, skills and read-only MCP code.
- [x] Dependency fixes, backup/restore drill, production overlay, runbook, QA matrix.
- [ ] Map Notion pages to structured prices and schedules (needs the real page structure).
- [ ] External outage alerting; scheduled off-site backups.
- [ ] Close the PARTIAL rows in the [QA matrix](docs/qa-matrix.md).

## Review follow-ups (9 December 2026)

- [x] Worker import crash, migration 087, WAHA send safety, admin route scoping, backup hardening, Academy redesign and palette.
- [x] Coach-notice retry backoff; AI turn budget lock; coach notices to a group (replaces LID mapping); separate Hermes/WAHA egress; Hermes tmpfs size.
- [x] Audit-history cascades (migration 096); `try_confirm_draft` failure handling (migration 095); billing cycles in zh/ms confirmations; QA-19 closed locally.
- [x] QA-09 two admins in separate browsers (2026-12-10).
- [ ] QA-31 live outage drill (needs a stack not tied to the personal WhatsApp).
- [x] Public sign-up disabled; sign-up only through invitations (migration 097).
- [x] SPEC §20 defaults confirmed by the owner (2026-12-10).
- [x] Privacy policy draft at `/privacy` (en/zh/ms).
- [x] Live updates on Trials, Academy and Contacts.
- [x] Knowledge base in Academy with categories, on/off and a real-agent test box.
- [x] Search by meaning wired to the agent (needs an OpenAI key to switch on); six FAQ templates (off until filled in).
- [ ] Fill in and switch on the knowledge templates (owner).
- [ ] Fill the legal entity, registration number and privacy contact in `src/app/privacy/page.tsx`.
- [ ] Restart WAHA at a time the owner picks so `waha-egress` applies.

## Needs the user

- [ ] Model provider and budget.
- [ ] Meta test WABA/number and coach template.
- [ ] WAHA test number and QR scan.
- [ ] Notion integration token.
- [ ] Real business data, domain/Cloudflare, sign-off of SPEC §20 defaults.

## WAHA live test (personal account)

- [x] Session `default` paired and WORKING; allow-list, typing simulation and send spacing in place.
- [x] Owner supplied the test sender's number; it and its `@lid` id are in `WAHA_CHAT_ALLOWLIST`.
- [ ] First live customer exchange verified end to end (paused by the owner).
- [x] Academy pages checked with the imported Notion data.


## Owner requests (10 December 2026)

- [x] Hide Pipelines, Broadcasts, Automations and Flows from the sidebar; dashboard "New" menu offers contact and trial.
- [x] Dashboard shows trial data: trials booked, no-show rate, upcoming trials (7 days), trials needing a coach.
- [x] Day-before trial reminder to the parent from 10:00 Kuala Lumpur time (migration 102, worker poll every 5 min).
- [x] Old `art-sport-wacrm` folder moved to the volume Trash.
- [ ] Write each booked trial into Notion: deferred by the owner (2026-12-10); needs a Notion integration token with edit access and the target database link.
