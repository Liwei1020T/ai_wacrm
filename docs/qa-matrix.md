# QA acceptance matrix (SPEC §19)

Checked 9 December 2026 on the uncommitted working tree above upstream `97f74e0`. All runs were local, with synthetic data, a fake model and fake WhatsApp senders.

- **LOCAL** – the assertion passed in a local automated or browser check. It is not live acceptance.
- **PARTIAL** – part of the assertion was checked; the rest is named.
- **BLOCKED** – needs an account, credential, device or business decision that has not been provided.

| ID | Result | Evidence and what is missing |
|---|---|---|
| 01 | LOCAL | [Clean-reset report](clean-reset-report.md). |
| 02 | LOCAL | Upstream pin and licence kept; `npm ci` from the lockfile; all 84 migrations replay on an empty database. Next.js moved 16.3.8 → 16.5.1 for security fixes. |
| 03 | BLOCKED | No Meta or WAHA test number. |
| 04 | PARTIAL | No provider fallback (outbound-worker and manual-send tests). Duplicate numbers are refused between WAHA bindings only, not between Meta and WAHA. |
| 05 | LOCAL | Webhook route tests; forged WAHA signature got 401; duplicate delivery made one message (`scripts/e2e-local.mjs`). |
| 06 | LOCAL | `verify-conversation-debounce.sql`; three quick messages produced one turn in the end-to-end run. |
| 07 | PARTIAL | Expired-lease reclaim and stale-token rejection in SQL. A killed worker container was not drilled: the live worker serves the owner's personal WhatsApp, so the drill waits for a separate stack or number. |
| 08 | LOCAL | Outbox and coach-notification fixtures: FAILED retries are bounded, UNKNOWN is never resent. |
| 09 | LOCAL | 2026-12-10, two independent browsers (built-in pane as owner, Playwright Chromium as a second admin). The second admin joined through an invitation, shared the same account and role permissions, and changed AI/person handling on the same chat; the owner's page showed it and the owner took over; the second admin's page updated live. A write with a stale ownership version returned 409 and changed nothing. Cross-account and browser-role denial in SQL. Test user, invitation and chat were deleted afterwards. |
| 10 | LOCAL | Ownership fixtures, send-route tests (takeover before send), WAHA phone-side takeover, Take over button in the browser. |
| 11 | PARTIAL | Resume/reopen policy in SQL. Whether a real model honours earlier human promises is unverified. |
| 12 | PARTIAL | Pinned Hermes probe listed zero toolsets. Skills stay unloaded by decision: the pinned image exposes them only with the write tool `skill_manage` (`hermes/README.md`); their rules run in the system prompt and server checks. The MCP server is not connected. |
| 13 | PARTIAL | Each turn uses a new transcript id and reads one conversation. Not tested with a real model under concurrency. |
| 14 | PARTIAL | `scripts/agent-eval` (real DeepSeek, real sessions/pricing, invented messages, no WhatsApp): 21 scenarios in en/zh/ms/Manglish. Final build: 3 runs, 63/63 passed (one turn needed the production retry), p50 2.3 s, max 6.8 s. Prices always matched the pricing table; complaints, discounts, human requests and unknown facts handed off; injection and off-topic refused; booking, adult booking, cancel and reschedule produced correct summaries. Fixed along the way: UTC times (migration 088), masked phone breaking bookings, false success-claim rejection, denial of free trials. Round 2 (2026-12-09): 37 scenarios incl. typos, mixed and colloquial Chinese, two children, missing age, 17-year-old, spam, bank-detail requests; 37/37 and 36/37, then 18/18 on the Chinese and booking subset after `checkReplyLanguage`. Round 3: what-to-bring (en/zh/ms) and sibling offer answered from the Notion trial template after migration 089 (Chinese knowledge search). Not acceptance: real parents' wording, media and confirmation by a real model are still untested. |
| 15 | PARTIAL | Complaints, refund, discount and human requests handed off in the agent run. The enrolled-student path is covered by unit tests only. |
| 16 | BLOCKED | No Notion token. The crawler only issues reads and stays inside the root tree (unit test). |
| 17 | LOCAL | Pagination, 429 retry and abort-on-error against fixtures. Sync route test (fake database client): changed pages return to review, unchanged pages are skipped, vanished pages become MISSING while the published copy stays, crawl failure or empty result writes nothing, publish refuses unreviewed text. No real Notion token yet (QA-16). |
| 18 | PARTIAL | A prompt-injection message was refused. No Notion content was used. |
| 19 | LOCAL | Route tests: a repeated import of unchanged pages writes nothing; changed pages go back to review while the published copy stays; republishing rebuilds the index in the same document, and `ingestDocument` keeps old chunks until new ones are stored. Bookings and prices use only PostgreSQL records, so unpublished Notion text cannot affect them. Notion pages are **not** mapped to prices or schedules; no real Notion token (QA-16). |
| 20 | BLOCKED | No real business data has been entered or approved. |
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
| 32 | LOCAL | Trials, Academy, Inbox checked at desktop and 375 px. Venues, Pricing, Schedules and Sessions show the imported Notion data; Knowledge, WAHA connections and AI settings render at desktop and 375 px. |
| 33 | PARTIAL | No secrets matched in the diff or new files; app logs held no test phone, name or token. Public routing is not deployed. |
| 34 | LOCAL | Booking race, job claim with `SKIP LOCKED`, cross-account and stale-revision denial, forged signature, action allow-list tests. |
| 35 | PARTIAL | Encrypted backup restored into a throwaway database with matching row counts. Storage archive only listed; WAHA session restore untested; **no external outage alerting**; sign-off pending. |
