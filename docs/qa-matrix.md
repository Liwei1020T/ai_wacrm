# QA acceptance matrix (SPEC §19)

Checked 9 December 2026 on the uncommitted working tree above upstream `97f74e0`. All runs were local, with synthetic data, a fake model and fake WhatsApp senders. Rows 02, 03, 14, 20 and 32 were brought up to date on 12 December 2026 (commit `9232b2d`); the others are as first checked.

- **LOCAL** – the assertion passed in a local automated or browser check. It is not live acceptance.
- **PARTIAL** – part of the assertion was checked; the rest is named.
- **BLOCKED** – needs an account, credential, device or business decision that has not been provided.

| ID | Result | Evidence and what is missing |
|---|---|---|
| 01 | LOCAL | [Clean-reset report](clean-reset-report.md). |
| 02 | LOCAL | Upstream pin and licence kept; `npm ci` from the lockfile; all 124 migrations replay on an empty database. Next.js moved 16.3.8 → 16.5.1 for security fixes. |
| 03 | BLOCKED | WAHA is paired with the owner's personal number and one allow-listed test chat; no independent test number. Meta screens are hidden. |
| 04 | PARTIAL | No provider fallback (outbound-worker and manual-send tests). Duplicate numbers are refused between WAHA bindings only, not between Meta and WAHA. |
| 05 | LOCAL | Webhook route tests; forged WAHA signature got 401; duplicate delivery made one message (`scripts/e2e-local.mjs`). |
| 06 | LOCAL | `verify-conversation-debounce.sql`; three quick messages produced one turn in the end-to-end run. |
| 07 | PARTIAL | Expired-lease reclaim and stale-token rejection in SQL. A killed worker container was not drilled: the live worker serves the owner's personal WhatsApp, so the drill waits for a separate stack or number. |
| 08 | LOCAL | Outbox and coach-notification fixtures: FAILED retries are bounded, UNKNOWN is never resent. |
| 09 | LOCAL | 2026-12-10, two independent browsers (built-in pane as owner, Playwright Chromium as a second admin). The second admin joined through an invitation, shared the same account and role permissions, and changed AI/person handling on the same chat; the owner's page showed it and the owner took over; the second admin's page updated live. A write with a stale ownership version returned 409 and changed nothing. Cross-account and browser-role denial in SQL. Test user, invitation and chat were deleted afterwards. |
| 10 | LOCAL | Ownership fixtures, send-route tests (takeover before send), WAHA phone-side takeover, Take over button in the browser. |
| 11 | PARTIAL | Resume/reopen policy in SQL. Whether a real model honours earlier human promises is unverified. |
| 12 | PARTIAL | Worker calls OpenCode Go in fresh, tool-free requests. Reply and voice tests cover tool requests, malformed replies and bounded correction. The MCP server is disconnected. The 13 December log records synthetic prompts sent to a real model. Live isolation and the latest correction policy still require acceptance. |
| 13 | PARTIAL | Each turn uses a new transcript id and reads one conversation. Not tested with a real model under concurrency. |
| 14 | PARTIAL | `scripts/agent-eval` (then through Hermes, now direct to OpenCode Go; `deepseek-v4.1-flash`, 13 December: 114/114 direct after two harness fixes, real sessions, pricing and knowledge, invented messages, no WhatsApp): 42 scenarios in en/zh/ms. 12 December: 39/42 on data saved that morning, the other three only because their class had started; rerun with later dates 3/3. No real customer messages. |
| 15 | PARTIAL | Complaints, refund, discount and human requests handed off in the agent run. The enrolled-student path is covered by unit tests only. |
| 16 | BLOCKED | No Notion token. The crawler only issues reads and stays inside the root tree (unit test). |
| 17 | LOCAL | Pagination, 429 retry and abort-on-error against fixtures. Sync route test (fake database client): changed pages return to review, unchanged pages are skipped, vanished pages become MISSING while the published copy stays, crawl failure or empty result writes nothing, publish refuses unreviewed text. No real Notion token yet (QA-16). |
| 18 | PARTIAL | A prompt-injection message was refused. No Notion content was used. |
| 19 | LOCAL | Route tests: a repeated import of unchanged pages writes nothing; changed pages go back to review while the published copy stays; republishing rebuilds the index in the same document, and `ingestDocument` keeps old chunks until new ones are stored. Bookings and prices use only PostgreSQL records, so unpublished Notion text cannot affect them. Notion pages are **not** mapped to prices or schedules; no real Notion token (QA-16). |
| 20 | BLOCKED | Real venues, prices and timetable are entered. Venue addresses, class descriptions and six knowledge templates are empty, and nothing is signed off. |
| 21 | LOCAL | `verify-booking-agent.sql`: no booking without confirmation, modified or stale confirmation rejected; drafts are bound to one conversation. `verify-confirm-failures.sql`: a session closed before the "yes" books nothing and asks for another time; a booking changed by staff or an unexpected error hands off. |
| 22 | LOCAL | Idempotent commit in SQL; one booking in the end-to-end run; two concurrent connections produced one booking. |
| 23 | LOCAL | Siblings book independently; a second active booking is refused. The completed-trial refusal is in code without its own assertion. |
| 24 | LOCAL | Started, cancelled and trial-unavailable sessions refused (`verify-booking-rules.sql`). |
| 25 | LOCAL | Reschedule notifications in SQL. A customer confirming a cancellation after class started hands off with `CLASS_STARTED` and keeps the booking (`verify-booking-lifecycle.sql`). |
| 26 | LOCAL | Changing a booked session raises an action item. |
| 27 | LOCAL | Assigned coach notified; booking without a coach succeeds and raises an action item. |
| 28 | LOCAL | New, reschedule, cancel and coach add/remove notifications asserted; cancelled bookings get no swap notice; failure keeps the booking (`verify-booking-lifecycle.sql`). |
| 29 | PARTIAL | Coach conversations never go to AI. Meta template, window and opt-in behaviour needs a real account. |
| 30 | LOCAL | A result cannot be recorded before class. After class, COMPLETE and NO_SHOW are recorded with history; a completed trial cannot be rebooked, a no-show needs an admin reason (`verify-booking-lifecycle.sql`). |
| 31 | PARTIAL | Model failure and daily turn limit. Database down at ingress answers 503 for Meta and WAHA (route tests); Notion failure leaves knowledge unchanged (route test); a failed WAHA send is never resent blindly (outbox fixtures). No live database or WAHA outage drill: the stack serves the owner's personal WhatsApp. |
| 32 | LOCAL | Earlier desktop and 375 px checks covered Trials, Academy and Inbox. On 14 December, AI settings and AI activity passed local preview checks at 320, 375, 1024 and 1366 px. Covered model conflict, filtering, receipt state, review, keyboard interaction and usage retry with synthetic data. Physical device and screen-reader acceptance remain open. |
| 33 | PARTIAL | No secrets matched in the diff or new files; app logs held no test phone, name or token. Public routing is not deployed. |
| 34 | LOCAL | Booking race, job claim with `SKIP LOCKED`, cross-account and stale-revision denial, forged signature, action allow-list tests. |
| 35 | PARTIAL | Encrypted backup restored into a throwaway database with matching row counts. Storage archive only listed; WAHA session restore untested; **no external outage alerting**; sign-off pending. |

### 13 December 2026 · local regression evidence

Working tree above `61cbffa`. QA-14/15/20 have synthetic handler checks for scoped quotes, reply claims and reason codes. Real model evaluation is still pending. QA-21/23/25/27 now include action-specific confirmation, sibling isolation, committed booking reference and notification setup checks. QA-32 includes a separate browser preview at 1366 and 375 px with local network fixtures. See [implementation status](implementation-status.md) for commands and limits. No live acceptance status changed.

### 13 December 2026 · Agent operations, working tree above 61cbffa

QA-07/08/10/11/13/14/15/20/25/31/32/34 have supplemental local checks in the [implementation log](implementation-status.md). Synthetic model calls validate proposals only. No change to channel acceptance or release sign-off. Expanded scenario definitions are not pass counts.

### 13 December 2026 · Worker claim and offered sessions

QA-14/20/21/22/25/31/32/34 have additional local regression evidence above 61cbffa in the implementation log. The 14-case model smoke run covers structured replies and proposals only. No live channel sign-off.

2026-12-13 · Migration 130, working tree above 61cbffa. Additional local evidence for QA-06/13/14/20/23/32/34 is in the reception entry in implementation-status.md. Isolated SQL replay and a mocked mobile/desktop component preview do not promote any live channel gate.

2026-12-13 · Working tree above 2f2cd41, migration 131. Local regressions cover QA-07/08/14/23/31. See verify-confirm-failures.sql for bounded retries, verify-booking-agent.sql for distinct reminder and reply receipts, and agent-operations.test.ts for child identity, numbered offers and Chinese names in English/Malay conversations. Live status unchanged.
