# Implementation plan and status

SPEC v4.0.1 applies from Phase 0. The starting wacrm commit is `97f74e0313d2ba6ec81d12f33058e614c6b11377`.

| Phase | Status | Work and exit evidence |
| --- | --- | --- |
| 0 — Clean Reset & Foundation | BLOCKED | Clean reset, upstream audit and isolated local verification passed. Real model turns run through Hermes on OpenCode Go, and the owner's WhatsApp number is paired with WAHA (allow-listed). Still open: an independent WhatsApp number, the Meta test number (Meta screens hidden) and the exit evidence. |
| 1 — CRM & Agent Integration | LOCAL_DONE, live BLOCKED | Queue, debounce, outbox, ownership and handoff pass locally; the first AI reply went out through WAHA on 11 December. Two real numbers and real Hermes isolation are untested. |
| 2 — Knowledge & Business Management | LOCAL_PARTIAL, live BLOCKED | Admin data and booking transactions pass locally; real venues, prices and timetable are entered. Notion sync is untested against the real tree and Notion-to-price mapping is not built (import hidden from the menu). |
| 3 — AI Skills & Automation | LOCAL_PARTIAL, live BLOCKED | Confirmed booking, changes and coach notices pass with a fake model. The real model passes 42 scripted scenarios in en/zh/ms without WhatsApp. Skills go into the prompt and Hermes opens no tools (see `hermes/README.md`); MCP is not connected. |
| 4 — Production & Testing | LOCAL_PARTIAL, live BLOCKED | See [QA matrix](qa-matrix.md) and [runbook](runbook.md). No external alerting, scheduled off-site backup, deployment or sign-off. |

Table updated 12 December 2026 (commit `9232b2d`); the sections below it are a dated log. Phases 1–4 were built locally at the user's instruction while the Phase 0 external checks stay open. No phase gate is claimed as passed.

## Phase 0 evidence

- Passed. Two separate users with the `admin` role in the same account each saw and updated exactly one of two test contacts under the authenticated PostgreSQL role. The other contact belonged to a separate account. The transaction rolled back. This verifies equivalent database permissions for these contact operations. Separate browser login and permissions in other modules still require acceptance.

- Passed. The Compose wacrm Meta webhook returned the exact challenge as plain text with HTTP 200 using a temporary encrypted local verification token. A wrong token returned HTTP 403 and missing parameters returned HTTP 400. Removed the isolated fixture account and verified its auth user was gone. This was a loopback check without a Meta account.

- Passed. A PostgreSQL transaction created two temporary users and one contact per account. Under the authenticated role for the first user, only its own contact was visible and an update targeting the second account affected zero rows. The fixture transaction rolled back. This check covers the contacts table; the full multi-admin acceptance gate remains open.

- Runtime recheck on 9 December 2026. Inspected all 10 running `artsport-v4` containers. Named volumes use the new project prefix, mount sources exclude the retired checkout, and all published ports bind to loopback on the API gateway. The old Compose project had zero containers. The login route returned HTTP 200 and the upstream schema verifier passed again.

- Passed. Read the complete v4.0.1 specification, confirmed the workspace boundary and fetched a fresh upstream checkout. The pinned tree passed `git fsck --connectivity-only` and had empty porcelain status before adding the new specification and records.
- Passed. After authorization, retired the old Docker deployment and cleared its working tree of the legacy implementation. See [the clean-reset report](clean-reset-report.md) and [the upstream audit](upstream-audit.md).
- Passed. Clean `npm ci`, `npm run lint` (40 upstream warnings and zero errors), `npm run typecheck`, and `npm test` (1,728 tests across 160 files) on Node 24.18.0.
- Passed. Started the official Supabase services under `artsport-v4` with independent database and Storage volumes. Applied 58 upstream migrations to a pristine database with `psql -v ON_ERROR_STOP=1`. The upstream schema verifier passed. PostgreSQL reported pgvector 0.8.2, zero contacts and zero messages after migration.
- Passed. The host standalone build and `docker compose build wacrm` both completed. On the Compose instance at `http://127.0.0.1:13000`, Chrome via Playwright verified an unauthenticated redirect to login, password sign-in with a fresh local fixture, and access to the authenticated Inbox.
- Passed. The Compose wacrm webhook returned HTTP 401 to an unsigned Meta request. An authenticated provider exchange remains a separate check.
- Passed. The private Node worker probe reached Hermes v1.0.0, verified HTTP 401 without its key, read authenticated capabilities, and found zero enabled toolsets. The probe ran without provider egress or a model key. The WAHA 2026.11.1 CORE / NOWEB probe verified HTTP 401 without its key, returned the pinned version, and listed zero sessions with the key.
- Production gate. `npm audit --omit=dev` on the pinned lockfile reported 16 advisories (9 moderate, 5 high, 2 critical). Dependency remediation and production acceptance remain open.
- Live checks deferred by the user on 9 December 2026. They require model-provider access, Meta test-number credentials and an independent WAHA test number with scan authorization. Designated Notion integration access is a Phase 2 checkpoint.

## QA

QA-01 passed for the clean reset and independent local startup. QA-02 passed for the upstream pin, lockfile install and clean migration execution. Phase 1 local testing may proceed. Live acceptance remains deferred.

## Phase 1 evidence

- Migration 075 attaches a server-selected provider to an outbox claim. A WAHA-mapped contact uses only its enabled, same-account session and chat ID. A disabled or mismatched WAHA mapping yields no route. The Node runner does not invoke a sender when the route is missing and never tries a second provider. Both PostgreSQL regression files and four outbox runner tests passed, along with TypeScript. Live credential binding and process activation remain pending.

- Migration 074 materializes new WAHA inbound text in the CRM within the same transaction as the signed event and conversation job. A private mapping keys contacts by WAHA session and chat ID. WAHA contacts have no Meta phone or BSUID on their CRM row, so existing Meta contact resolution cannot silently route their messages. The local `verify-waha-ingress.sql` fixture passed with an existing same-number Meta contact, a duplicate WAHA event and an outbound echo. It observed two distinct contacts, one customer message, one unread bump and one pending revision. Historic envelopes accepted before migration 074 are not replayed by this migration. Outbound echo reconciliation and UI route selection remain pending.

- Migration 073 and `POST /api/webhooks/waha` add signed, bounded WAHA ingress. The pinned sender implements bare hexadecimal HMAC-SHA512. The handler verifies the configured session and waits for the service-only database write. PostgreSQL derives ownership from an enabled session binding and deduplicates by session, provider message, event kind and status. The route and rolled-back SQL fixtures passed, as did TypeScript. Live session pairing, Compose rollout and replay into the CRM are pending.

- Added a WAHA event normalizer using the pinned NOWEB event DTOs and acknowledgement enum. It produces the same inbound identity for `message` and `message.any`, preserves one-to-one LID addresses, separates outbound API echoes and app sends, and normalizes delivery acknowledgements. Other sessions, groups, broadcasts and inbound media are ignored. Six fixture tests and TypeScript passed. The authenticated ingress endpoint, tenant/session binding and persistence are pending.

- Added the WAHA direct-chat text adapter. The pinned NOWEB image returns a Baileys message key from `/api/sendText`. The adapter converts that key to the serialized direct-message ID used by WAHA events and treats missing or ambiguous receipts as UNKNOWN. Verified the request shape against [WAHA's official documentation](https://waha.devlike.pro/docs/how-to/send-messages/) and the receipt shape against the pinned container source. Five adapter tests, two outbox-worker tests and TypeScript passed. The adapter is not wired to a live session.

- Migration 072 exposes a service-role-only dispatch claim and completion pair for the Node outbox runner. A confirmed receipt records SENT; an interrupted provider response records UNKNOWN without a second send attempt. Two worker tests, TypeScript and a PostgreSQL service-role regression passed. The runner still needs a provider adapter and its own activation path.

- The Docker worker image finished building. The one-off Compose run with the worker disabled exited successfully and left no worker container running. A separate local process test started the same Node entry point with real PostgREST and a loopback fake Hermes endpoint. It polled and staged exactly one reply, then exited with code 0 after SIGTERM. The synthetic account and dependent data were removed. No live integration was activated.

- Added a standalone Node worker entry point and an opt-in `conversation-worker` Compose profile. Startup exits with the worker disabled, rejects missing configuration when enabled, and uses bounded HTTP calls and graceful shutdown. Eight focused tests, including the existing local database integration, and TypeScript passed. Real Hermes activation remains deferred.

- Added the Hermes chat transport for the worker. Source inspection of the pinned image showed that setting `X-Hermes-Session-Id` causes Hermes to load its own history instead of taking the body history. The adapter therefore uses a new random transcript ID per turn and sends the CRM transcript together as untrusted request data. It requires the same ID to be echoed and accepts only a complete JSON text reply. Four transport tests and TypeScript passed. Live inference and tool/session isolation against a real model remain deferred.

- The Node single-turn worker passed an integration test against running local PostgREST and PostgreSQL using an isolated test account and an injected model response. It claimed revision 1, read only the test conversation text, staged one PENDING reply and advanced the completed revision to 1. The test account and its dependent records were removed. The test used no Hermes inference or WhatsApp credentials.

- Migration 071 adds service-role-only RPCs for one Node worker turn. The TypeScript worker function claims a lease, loads text history for the claimed conversation, passes a 30-second abort signal to the injected model function and either stages a fenced reply or records failure. The SQL privilege check, three worker tests and TypeScript passed. An uncertain outbox write is not repeated within the turn. This is a callable worker function rather than a running polling service. Hermes transport, live activation and provider dispatch still require wiring.

- Migration 070 adds final outbox claim checks for current ownership and message revision, one in-flight AI dispatch per conversation, fenced outcome recording and recovery of expired dispatches as UNKNOWN. The local PostgreSQL regression passed for skipped takeover replies, duplicate-claim rejection, invalid token and missing receipt rejection, a stored provider receipt, and exclusion of UNKNOWN rows from claims. No process invokes the real provider dispatch yet. Delivery callbacks and reconciliation remain pending.

- Migration 069 adds the private AI reply outbox. A verified current lease can atomically mark its conversation revision complete and queue one reply tied to its account, conversation and ownership version. Local PostgreSQL tests confirmed stale-token and stale-revision rejection, one outbound row after a repeated completion, and rollback of job completion when the outbox insert fails. This stages a reply only. Provider dispatch, final ownership recheck and delivery status handling remain open.

- The local Compose configuration disables native inbound flows, automation triggers and AI auto-reply at the Meta webhook dispatch point. Verified messages still persist in the CRM and reach the public `message.received` hook. All 47 webhook tests and TypeScript checks passed. The image containing the guard and manual-send takeover was rebuilt and deployed. A local signed text webhook and its identical retry both returned HTTP 200. PostgreSQL held one envelope, one CRM message and internal processing event, and a pending conversation at revision 1 in HUMAN mode. The fixture account and envelope were removed. No external accounts were used. Other native send entry points, including scheduled automation and broadcast routes, require separate controls before provider activation.

- Migration 068 adds a five-claim limit, exponential retry delays with jitter and dead-lettering for failed jobs or jobs whose final lease expires. A current token and message revision are required to record a failure. The local PostgreSQL regression passed for backoff, stale revision rejection, five attempts, terminal-state exclusion and recovery of the final expired lease into dead-letter state. Delivery to Hermes, operational handling of dead letters and Outbox remain pending.

- Migration 067 connects the Inbox manual send route to a server-only ownership command. It rechecks agent membership and commits HUMAN ownership and the upstream auto-reply pause before the provider call. The SQL fixture confirmed stale-lease rejection and a single audit record across repeated takeover calls. The focused 32 send tests passed, including ordering and HTTP 503 with zero provider calls when takeover fails. TypeScript passed. The manual-send change still needs local app deployment. The existing provider call is synchronous and remains outside the database transaction. Outbox routing and dispatch fencing are pending.

- A local HTTP run exposed a timeout when the ownership command used the database serialization failure code for a stale form. The command now returns `PT409` for that conflict. A live service-role PostgREST check confirmed a successful resume, HTTP 409 for the stale revision, and a successful takeover with the current revision. Five route tests passed after the fix. The rebuilt Compose app also passed a Chrome session check for HTTP 401 before sign-in, HTTP 200 for resume and takeover, HTTP 409 for a stale revision, HTTP 404 for a missing conversation, and exactly two audit rows for the two transitions. The test conversation was removed.

- Migration 066 and `PATCH /api/conversations/{id}/ownership` add an Admin-only server command. The request accepts `mode` and `expectedVersion`. The database rechecks the actor's account membership, locks the target conversation and records actual transitions in a private audit table. A stale version maps to HTTP 409. The local PostgreSQL fixture passed for the transition, idempotent same-mode request, stale version rejection, cross-account rejection and single audit entry. TypeScript passed. Inbox and manual-send integration are pending.

- Migration 065 adds conversation ownership and versioning. Conversations start in HUMAN mode during the local rollout. Changing ownership invalidates the existing lease, and completion locks and verifies that the conversation is still AI-owned. The PostgreSQL fixture passed for takeover, rejection of the stale lease, retaining pending work on resume, and rejection of a direct browser-role ownership update. Admin commands, manual-send integration, production defaults and outbound fencing are still pending.

- The user approved local Phase 1 implementation before external Phase 0 acceptance. Migration 061 adds an internal event to the same database transaction as each new customer message inserted through the existing service-role path. No existing message is backfilled.
- Applied migration 061 to the local Compose PostgreSQL database with `psql -v ON_ERROR_STOP=1`. A rolled-back SQL fixture inserted a customer message, its duplicate and an agent message under `service_role`. It asserted exactly one event and confirmed the authenticated browser role cannot select the event table.
- Migration 062 and the Meta POST route now store a signature-verified body before acknowledgement. Storage failure returns HTTP 503 and schedules no processing. A PostgreSQL fixture confirmed exact-body deduplication and denied direct execution to browser roles. All 46 webhook route tests and TypeScript checks passed. The rebuilt Compose image was deployed locally and the login endpoint returned HTTP 200. A temporary loopback Next.js process in the updated container used a generated test key. An invalid signature returned HTTP 401. A signed test envelope with no message entries and its identical retry both returned HTTP 200. PostgreSQL contained one matching envelope, which was removed after the check. Message-processing replay, interrupted-job recovery and delivery retention are pending.
- Migrations 063–064 schedule conversation work in the inbound event transaction and add PostgreSQL claims using `FOR UPDATE SKIP LOCKED`. The local `supabase/ci/verify-conversation-debounce.sql` fixture passed for debounce, out-of-order arrival, active and expired leases, rejection of old tokens and stale revisions, and a new debounce period after completion. A separate two-connection PostgreSQL check confirmed that the second claimant skipped the locked row within a one-second statement timeout, respected the committed lease, acquired a replacement after expiry, and could finish while the original token was rejected. The test account was removed. Worker integration, retry policy, ownership fencing and Outbox are pending.

### Phase 1 Meta text dispatch adapter

- Added a service-side adapter for the Meta branch of the dispatch contract. It resolves the conversation, contact and WhatsApp configuration within the claimed account, reuses upstream phone and BSUID address resolution and the Cloud API text helper, and passes the worker's abort signal to the request. Definitive rejections are FAILED. An ambiguous response or missing provider message ID is UNKNOWN, with a single request per dispatch.
- The adapter currently uses the account's unique current WhatsApp configuration. A durable binding to the original inbound Meta number and the live dispatch runner are still pending. No provider traffic was enabled.
- Executed `npx vitest run src/lib/whatsapp/meta-ai-send.test.ts src/lib/ai/outbound-worker.test.ts` (9 passed) and `npx tsc --noEmit` (passed) in the APFS scratch checkout. The Meta HTTP responses were fixtures.

### Phase 1 Meta inbound number binding

- Migration 076 copies the signed inbound envelope's Meta phone number ID from the CRM message to the private processing event in the insert transaction. A dispatch claim reads this binding from the latest inbound event. The adapter requires the exact account and phone number ID to match current configuration before sending. Historical unbound inbound events are ineligible for Meta dispatch.
- Applied migration 076 and its lookup index to the isolated local PostgreSQL. `verify-conversation-debounce.sql` passed with a bound Meta claim and `verify-waha-ingress.sql` passed with independent WAHA routing. The Meta webhook, Meta sender and dispatch worker suites passed 56 tests. `npx tsc --noEmit` and `git diff --check` passed.
- The outbound dispatch runner remains pending. No external channel acceptance was performed.

### Phase 1 outbound runner wiring

- The optional conversation-worker container now runs a separate polling loop for outbound dispatch when both `ARTSPORT_WORKER_ENABLED` and `ARTSPORT_DISPATCH_ENABLED` are true. Both flags default to false. The loop routes a claim to its Meta or WAHA adapter and requires complete dispatch configuration before claiming work.
- Moved the shared Graph text request and error helpers into a native-TypeScript module so the worker and Next.js can use the same sender without introducing a runtime loader. Existing exports remain available through the original Meta API module.
- The worker image built with `docker build --target conversation-worker`. A network-disabled `docker run` confirmed disabled startup. A separate native Node worker run against loopback RPC and WAHA HTTP fixtures verified a single send and submission of its provider receipt to the finish RPC. Four targeted Vitest suites passed (80 tests), along with `npx tsc --noEmit` and `git diff --check`.
- Real dispatch remains disabled. The WAHA probe network is intentionally internal during local verification. Real account connectivity and provider callback reconciliation remain outstanding.

### Phase 1 WAHA callback reconciliation

- Applied migration 077 to the isolated PostgreSQL. The worker persists the WAHA session alongside a successful provider receipt. Dispatch polling reconciles durable WAHA acknowledgements by account, session and provider message ID, including events committed before the sender's response is stored. A receipt with no provider message ID stays unresolved and is never guessed from the callback.
- PostgreSQL `verify-waha-ingress.sql` passed with an early foreign-session acknowledgement that left the reply at SENT and a matching read acknowledgement that advanced it to DELIVERED. `verify-conversation-debounce.sql` also passed, including the existing Meta claim and receipt contract.
- The outbound-worker and WAHA event test suites passed all 10 tests, and `npx tsc --noEmit` and `git diff --check` passed. Meta callback reconciliation and live channel acceptance remain outstanding.

### Phase 1 Meta callback reconciliation

- Applied migration 078 to isolated PostgreSQL. The verified Meta webhook delivery transaction captures terminal-status callbacks with a known account and phone number. Worker polling reconciles them against a matching account, dispatch phone number and provider message ID. READ and DELIVERED map to DELIVERED in the Outbox. The worker can match a callback saved before it wrote its send receipt.
- `verify-conversation-debounce.sql` passed with a Meta read callback inserted through the durable delivery RPC before the worker's receipt. The claim RPC subsequently advanced the reply to DELIVERED. `verify-waha-ingress.sql` passed against the expanded receipt RPC.
- The Meta webhook and outbound worker suites passed 51 tests. `npx tsc --noEmit` and `git diff --check` passed. The SQL check exercised the database persistence boundary, and the route suite exercised signature and acknowledgement behavior separately. Real provider acceptance remains pending.

### Phase 1 WAHA phone-side takeover

- Applied migration 079 to isolated PostgreSQL. A verified WAHA APP-source outbound echo switches its existing bound conversation to HUMAN in the webhook event transaction. The existing ownership fence revokes the AI lease. The audit records the WAHA message ID and source without attributing the phone action to a CRM user.
- `verify-waha-ingress.sql` passed with a service-role API echo that left AI ownership intact, a phone echo that disabled AI and revoked the lease without creating an inbound revision, and a duplicate phone echo that left a subsequent ownership change intact. `verify-conversation-debounce.sql` and `git diff --check` passed.
- Actual WAHA source reporting and Meta Coexistence echoes are pending live verification. The phone-echo handler requires an existing conversation in the matching account and WAHA session.

## Phases 2–4 local evidence (9 December 2026)

Working tree above upstream `97f74e0`, nothing committed.

- `npx tsc --noEmit` passed. `npx vitest run`: 175 files, 1,789 tests passed. `npx eslint`: 0 errors, 43 warnings.
- `npm audit`: 0 vulnerabilities after Next.js 16.5.1 and `npm audit fix`. `eslint-plugin-react-hooks` is pinned to 7.0.1 to keep upstream lint behaviour. `mcp-server` is excluded from the root type check.
- App and worker images rebuilt; app redeployed at `http://127.0.0.1:13000`.
- `scripts/verify-clean-migrations.sh`: 84 migrations on an empty database, five SQL fixtures and a concurrent-booking race passed.
- `scripts/e2e-local.mjs` passed against the rebuilt app.
- Backup and restore drill passed with matching row counts.
- Browser: Trials, Academy areas (including add), Inbox takeover; desktop and 375 px.

Results per case are in the [QA matrix](qa-matrix.md).

## Model provider and WAHA test setup (9 December 2026)

- Hermes uses the built-in `deepseek` provider with model `deepseek-flash` (DeepSeek V4.1 Flash). The key is `DEEPSEEK_API_KEY` in the local Compose env file and is not in Git.
- Real model smoke test through Hermes with the worker's own request code and synthetic business data (no WhatsApp, no database): English enquiry, Chinese trial request, Malay price question, complaint and a prompt-injection attempt. All five replies were valid JSON and passed the server allow-list. The complaint and the unanswerable price question handed off; the injection was refused. Latency was 1.5–6.6 s. Five cases are a smoke test, not QA-14/15/18 acceptance.
- Local stack redeployed with `compose.production.yml`: WAHA has outbound access, the app and WAHA reach each other, the worker is enabled and healthy. New conversations stay HUMAN until an Admin switches a chat or the account default to AI.
- WAHA pairing with a test number has not been done.

## WAHA safeguards for the owner's personal account (9 December 2026)

- Session `default` paired by the owner and WORKING. The number is the owner's own, so no personal chat may enter the CRM and no unsolicited message may leave.
- `WAHA_CHAT_ALLOWLIST` gates both ingestion (webhook) and sending (sender). Empty means nothing. A correctly signed event from an unlisted chat returned 204 and left zero rows in `messages`; a unit test confirms the sender refuses unlisted chats before any request.
- Sends show typing and keep a 5–9 s gap. No volume cap beyond the allow-list is implemented.
- Before this change was deployed the database held zero WAHA contacts, events and conversations.
- Full suite: tsc clean, 175 files / 1,790 tests, eslint 0 errors.


## Booking lifecycle and page checks (9 December 2026)

- New fixture `supabase/ci/verify-booking-lifecycle.sql`: cancel and coach add/remove notifications, after-class-start handoff, results after class (QA-25, QA-28, QA-30 now LOCAL).
- `scripts/verify-clean-migrations.sh`: 84 migrations, six SQL fixtures and the concurrent-booking race passed.
- Browser: Academy Venues, Pricing, Schedules and Sessions show the imported Notion data; Knowledge, WAHA connections and AI settings render at desktop and 375 px (QA-32 LOCAL).
- tsc clean; vitest 175 files / 1,790 tests; eslint 0 errors.
- WAHA allow-list now holds the owner's test number and its `@lid` chat id (confirmed via WAHA message history). The live exchange test is paused at the owner's request; new conversations still start HUMAN.
- QA-07 container-kill drill not run: the live worker serves the personal WhatsApp.

## Backend review fixes, design pass (9 December 2026)

Two read-only reviews (database, security) were run; confirmed findings fixed:

- **Worker was down since the WAHA guard change**: `waha-send.ts` imported `./waha-guard` without `.ts` and the file was not copied into the worker image, so the container crash-looped (no AI turns, sends or coach notices). Fixed; `src/lib/ai/worker-image.test.ts` now fails if a worker file imports a non-`.ts` path or a file the image does not copy (checked by reintroducing the bug). Worker is healthy again.
- **Migration 087**: WAHA ingress locks the conversation before the pending row (deadlock with the worker); a started trial without a result blocks rebooking with `RESULT_PENDING`, hands off and raises an action; every admin booking change needs a reason; changing a session expires drafts that quote it; no-notify assignments send nothing and only a real notice closes `COACH_UNASSIGNED`; stale coach notices cannot be retried; expired AI dispatches raise `REPLY_UNKNOWN`; `ai_reply_still_wanted` RPC; queue and per-student indexes. Fixture `verify-booking-lifecycle.sql` covers the booking rules. Applied to the local database.
- **WAHA sends**: the AI reply is re-checked right before `sendText` (owner takeover during simulated typing now cancels it); an abort before the request is FAILED, not UNKNOWN; the pacing slot is reserved before waiting; manual replies are not paced.
- **WAHA admin route** is limited to `ARTSPORT_ACCOUNT_ID` and `WAHA_WEBHOOK_SESSION` (route test).
- **Inbound** locations, contact cards and polls reach the Inbox as an attachment placeholder.
- **Backup** runs with `pipefail`, removes the plaintext dump on any exit and refuses an empty database dump; a test run succeeded.
- **UI**: Academy has grouped, URL-addressable sections, sortable tables with counts, `RM` amounts, status dots, skeletons; buttons block repeat clicks and show progress; success toasts; WAHA "Stop" asks for confirmation; motion respects reduced-motion. Default theme is the new "Court" green (WCAG AA on buttons); product name is "Art Sport CRM".
- Checks: tsc clean; vitest 177 files / 1,812 tests; eslint 0 errors; 85 migrations, six SQL fixtures and the booking race passed.

Not fixed yet: coach-notice retry backoff, AI turn budget race under concurrency, coach LID chats, Hermes/WAHA shared egress network, Hermes tmpfs size, `try_confirm_draft` catch-all, audit-history cascades. Public sign-up is still open because invitations use `/signup`; decide before going public.

## Design skills and guideline pass (9 December 2026)

- Installed (global, by owner's request): `google-labs-code/stitch-skills@taste-design` and `@design-md`, `vercel-labs/agent-skills@web-design-guidelines`, `shanev/skills@unslopify` (instruction-only; contents reviewed before use).
- Web Interface Guidelines fixes: `focus-visible` rings on fields, `Intl.NumberFormat` for MYR, `tel` inputs without spellcheck, QR image dimensions, `color-scheme` per mode, `touch-action: manipulation`, no `transition-all` on buttons, hover state on primary buttons.
- Google taste rules applied where they fit a dashboard: Inter replaced by Geist/Geist Mono, single green accent, skeleton loading. `DESIGN.md` records the system.
- QA-17 now LOCAL (Notion sync route test). Browser: Academy and Trials checked in dark and light mode.
- Checks: tsc clean; vitest 178 files; eslint 0 errors.
- Collapsible sidebar: icon rail with hover/focus tooltips, persisted per browser, mobile drawer unchanged; checked in the browser (collapse, tooltip, reload, expand, 375 px). vitest 178 files / 1,815 tests.
- Skills corrected (9 Dec 2026): removed `shanev/skills@unslopify`; installed `heydamir/unslop` (scripts reviewed: local Playwright/ffmpeg only, not run) and `google-gemini/demolab@gemini-frontend-design`. unslop audit rated the admin "light slop"; polish fixes: sentence-case group labels, Beta and role chips; no ping on unread/active dots; dashboard greeting replaced by the KL date; page titles `font-semibold`; named transitions on the broadcast wizard; `motion-safe` skeletons. tsc clean, vitest 178/1,815, eslint 0 errors; dashboard and Academy checked in the browser.

## Full UI audit and agent acceptance run (9 December 2026)

- UI audit of every page (unslop, Google `gemini-frontend-design`, Web Interface Guidelines): 27 uppercase tracked labels and badges to sentence case, 56 sub-11 px texts raised to 11 px, 13 `transition-all` named, 9 bold weights to semibold, italics removed, `…` in 39 strings per locale, robot emoji removed from the handoff note, reduced-motion rule for every animation, 23 unnamed dropdowns/switches and 3 search fields given accessible names, show/hide key button named. Visible labels trimmed per owner: Academy group titles replaced by dividers, duplicate section heading and the Beta tag removed, sidebar collapse is an icon with tooltip.
- Browser probe on 15 pages: no horizontal overflow, no text under 11 px, no unnamed controls left.
- Agent run (`scripts/agent-eval`, see QA-14): real model, real data, no WhatsApp. Migration 088 gives the model Kuala Lumpur times; verified in the replies and by a new assertion in `verify-booking-agent.sql`. Applied to the local database.
- Checks: tsc clean; vitest 178 files / 1,815 tests; eslint 0 errors; 86 migrations and all SQL fixtures passed on an empty database.
- Open: no class type has an age range, so child trial bookings often hand off; decision for the owner.

## Agent tuning from the acceptance run (9 December 2026)

Owner decisions: a class with no age range takes any age; a clearly adult student is booked into Adult Class (Adult Class `min_age` set to 18 in the local data, enforced by the server).

- Prompt: every listed session is open for a free trial; the customer's WhatsApp number is already known; never promise a staff call-back; adults go to Adult Class; missing age range is not a reason to hand off.
- `planTurn`: Hermes masks phone numbers it shows the model, and the masked echo replaced the real number so bookings never became ready; a malformed number now falls back to the known one. The success-claim check now applies only to model text that is actually sent (it rejected a valid cancellation that described the existing booking). Regression tests added.
- Agent run after the changes: 3 × 21 scenarios, 63/63 passed. vitest 178 files / 1,817 tests; tsc clean; eslint 0 errors.
- Known behaviour: a model reply that is not JSON fails the turn and is retried by the database (seen in about 1 of 60 turns).

## Realistic agent scenarios and Hermes skills (2026-12-09)

- `scripts/agent-eval` grew from 21 to 37 scenarios: shorthand and typos, a full Malay booking, Chinese mixed with English, colloquial Chinese, two children, a change of area mid-flow, a missing age, a 17-year-old, a request for bank details, equipment, several questions at once, a sick child with a booking, Tamil, vendor spam, and thanks after a booking. New checks: no reply over 900 characters, no unsourced 8+ digit number, no "shall I go ahead" while details are missing, minors never in Adult Class, `CASES=<regex>` to run a subset.
- Found and fixed: colloquial Chinese answered in Malay (prompt rule plus `checkReplyLanguage`, which rejects a reply with no Chinese to a message with 6+ Han characters so the turn is retried); thanks handed to staff; "shall I book?" asked before the age or parent name was known; "earliest is fine" asked again.
- Runs (live Hermes and DeepSeek, no WhatsApp, no writes): 37/37 and 36/37 before the last rules; then 3×6 Chinese and booking scenarios, 18/18. One non-JSON turn was retried. p50 2.8 s, p90 4.8 s, max 7.2 s.
- Hermes skills are **not** loaded, by decision. On the pinned image the skills index reaches the model only with the `skills` toolset, which includes the write tool `skill_manage`; that would let customer text change behaviour for later chats and breaks default-deny. `hermes/skills/*` now match the live rules and `hermes/README.md` records this.
- Gates: tsc clean; vitest 178 files / 1,819 tests; eslint 0 errors (43 warnings); verify-clean-migrations passed.
- Not covered: equipment answers (the local knowledge base is empty, so the agent correctly hands off); real parents' wording, voice notes and images.

## Notion trial template knowledge (2026-12-09)

- The Notion trial confirmation template ("Your trial class is booked", CS Query Dashboard → Trial Students → Quote Message) carries two fixed sections the earlier import missed: what to bring (racket optional, can be borrowed for the trial; sports attire; covered sports shoes; drinking water) and the sibling/pair offer (two children enrolling together each get a free racket, while stocks last). Added to the local knowledge base as one document with English, Malay and Chinese text; no student or parent data was copied.
- Migration 089: knowledge search also matches Chinese by two-character pairs, because the `simple` parser left a whole Chinese sentence as one token and Chinese questions never found anything. Fixture `supabase/ci/verify-knowledge-search.sql` covers English, Malay, Chinese and an unrelated Chinese greeting.
- Agent run: what-to-bring in en/zh/ms and the sibling offer answered from the template, discount request still handed off; 2 runs, 10/10.
- Gates: tsc clean; verify-clean-migrations 87 migrations and all fixtures passed.
- Open: the Notion sync route still has to bring this text in by itself once a Notion token is set; today it was entered by hand. The template also names the coach and the coach's phone, which the system's confirmation message does not include.

## Confirmed-booking message follows the Notion template (2026-12-09)

- Owner decision: once a trial commits, the parent gets the Notion trial template (student, age, parent, date, time, venue, area, class, coach and coach phone, free-trial note, venue fees and registration fee, what to bring, sibling offer). English as in Notion; Chinese and Malay versions translated. Rendered by the server in `agent-turn.ts` (`bookedMessage`), about 1,100 characters, under the 4,096 cap.
- Migration 090: `get_agent_context` sessions carry `coach` (session assignment first, then schedule; by priority). The worker drops it before calling the model, so coach phones never reach Hermes or DeepSeek; a worker test checks this.
- Gates: tsc clean; vitest 178 files / 1,822 tests; eslint 0 errors (43 warnings); verify-clean-migrations 88 migrations and all fixtures passed. A real session rendered correctly in en and zh.
- Limits: billing-cycle names stay in English inside the Chinese and Malay messages; the template text is in code, so Notion edits to it need a code change.
- Owner decisions, 2026-12-09: sending children's names and ages to DeepSeek is accepted (owner's statement: the provider does not train on this data; not independently verified here). The coach's own phone stays in the confirmation message. The model now sees each session's coach name, so it can answer "who teaches?"; the phone still reaches only the confirmed parent.

## Trial confirmation template editable in Academy settings (2026-12-09)

- The confirmation text is no longer fixed in code. Academy → Settings → "Trial confirmation message" edits it per language (English, 中文, Bahasa Melayu) with fields `{student} {age} {parent} {date} {time} {venue} {area} {class} {coach} {fee} {registration_fee}`; a line whose field is empty is left out. "Restore default" brings back the Notion template.
- Stored in `business_settings.trial_confirmation_template` (migration 091) and returned by `get_agent_context`. The worker strips it before the model call. The API rejects unknown fields, empty text and text over 3,000 characters, and does not save text identical to the default. A broken saved template falls back to the default at send time.
- `src/lib/ai/confirmation-template.ts` holds defaults, validation and rendering; it is copied into the worker image (Dockerfile) and covered by `confirmation-template.test.ts` and `agent-turn.test.ts`.

## Review follow-ups, round 1 (2026-12-09)

- **AI turn budget race** (migration 092): `claim_conversation_work` takes a per-account advisory lock before counting today's turns. `verify-clean-migrations.sh` now claims from two connections under a limit of 1 and expects one turn.
- **Coach notices to a group** (migration 093, owner decision): Academy → Settings → "Coach WhatsApp group" takes a WAHA group id (`…@g.us`). With it set, each booking event makes one notice naming the assigned coaches, sent through the WAHA coach session; the Cloud API cannot post to groups. Without it, the old per-coach path applies (opt-in, off by default). Only the coach-notice sender may post to groups; customer replies still cannot. The group id must also be in `WAHA_CHAT_ALLOWLIST`. Fixture `supabase/ci/verify-coach-group.sql`.
- **Coach-notice retry backoff** (migration 094): a failed send waits 1 minute, then 4, before the third and last try; a final outcome leaves admin retry immediate.
- **Hermes and WAHA egress** split into `hermes-egress` and `waha-egress`; **Hermes `/opt/data` tmpfs** capped at 512 MB. Hermes was recreated and answered two agent scenarios; WAHA was **not** recreated, so its network change applies on its next restart.
- Coach LID mapping is no longer needed for notices once the group is used.
- Gates: tsc clean; vitest 179 files / 1,827 tests; eslint 0 errors (43 warnings); verify-clean-migrations 92 migrations, all fixtures and both race checks passed.
- Still open: audit-history cascades; `try_confirm_draft` catch-all. The Docker disk is 97% full (72 of 79 GB).

## Review follow-ups, round 2 (2026-12-09)

- **Confirmation failures** (migration 095): `try_confirm_draft` no longer handles every failure alike. A session closed to trials between the summary and the parent's "yes" gets a server-rendered reply in the parent's language ("no longer open, nothing was booked or changed, tell me another time") and the chat stays with AI; the worker then stops without calling the model (`REJECTED:SESSION_UNAVAILABLE`). Every other business refusal (already booked, booking changed or closed by staff, unknown student or booking, plus the earlier handoff reasons) hands off. An unexpected error (unreadable draft field, constraint) hands off with `BOOKING_FAILED` and raises an action item instead of retrying five times; lock, serialization, resource and shutdown errors are re-raised so the job retries with backoff. Fixture `supabase/ci/verify-confirm-failures.sql`; worker test for the rejected path.
- **Audit history** (migration 096): deleting a contact on the Contacts page cascaded through its conversations and erased the ownership audit and the AI turn log (which also lowered today's AI turn count). Both now keep their rows with the conversation link set to null. Booking history and coach notices no longer cascade from a deleted booking or coach; such deletes are refused (the app only cancels bookings and deactivates coaches). Deleting a whole account still removes everything. Fixture `supabase/ci/verify-audit-retention.sql` failed before the migration and passes after.
- **Billing cycles in zh/ms confirmations**: the confirmation message translates the common words of the admin's free-text billing cycle (month, weeks, classes, class/week, hours, "RM… each", single class), e.g. `RM160 / 每月, 每周2堂`, `RM160 / sebulan, 1 kelas/minggu`. Anything else stays as typed. Unit test in `agent-turn.test.ts`.
- **QA-19**: route tests now show a repeated import of unchanged pages writes nothing, and republishing a reviewed page rebuilds its chunks in the same knowledge document (`ingestDocument` keeps old chunks until the new ones are stored).
- Migrations 095 and 096 applied to the local database; conversation worker rebuilt (WAHA not touched).
- Gates: tsc clean; vitest 179 files / 1,831 tests; eslint 0 errors (43 warnings); verify-clean-migrations 94 migrations, 10 fixtures and both race checks passed. Agent run (`CASES` en/zh/ms booking, reschedule, cancel): 5/5.
- Not done: QA-09 (two admins in a browser) needs the owner to sign in; a live database-outage drill (QA-31) was not run because the stack serves the owner's personal WhatsApp and WAHA may not redeliver webhooks it got a 503 for.

## Invite-only sign-up, QA-09, SPEC §20 sign-off (2026-12-10)

- Work committed locally on branch `artsport/v4` (`b15fae8`); nothing pushed. A real coach phone number in two unit tests was replaced with a fake one first.
- **Invite-only sign-up** (migration 097, owner decision): a `BEFORE INSERT` trigger on `auth.users` refuses any new user without a pending, unexpired invitation token in its sign-up metadata; the first sign-up reserves the invitation (`signup_user_id`), so a leaked link creates at most one user, so GoTrue's public `/signup` endpoint cannot create accounts. The token is stripped from user metadata on insert and on update (GoTrue rewrites metadata after the insert). Users created through the admin API with `app_metadata.invite_exempt = true` are allowed; fixtures and `scripts/e2e-local.mjs` set it. `/signup` without an invite shows an "Invitation only" card; the login and failed-invite pages no longer link to it. Fixture `supabase/ci/verify-invite-only-signup.sql`.
- Live check: a direct GoTrue sign-up without a token, and one with `invite_exempt` in user metadata, both failed and created no user. Sign-up through an invite link succeeded and the user joined as admin.
- **QA-09** closed locally (see the QA matrix).
- **SPEC §20 defaults** confirmed by the owner and recorded in SPEC §20. A privacy-policy text is still needed before going public.
- Gates: tsc clean; vitest 179 files / 1,831 tests; eslint 0 errors (43 warnings); verify-clean-migrations, all 11 fixtures and both race checks passed. Migration 097 applied locally and the wacrm image rebuilt; WAHA not touched.

## Privacy policy page (2026-12-10)

- Public `/privacy` page in English, Chinese and Malay, linked from the login page. It covers the PDPA notice items: data collected, purposes, AI replies with human takeover, children's data, recipients (coaches, WhatsApp/Meta, hosting, AI provider, possibly outside Malaysia), retention per the owner's default, access/correction/deletion rights with a 21-day reply, and security. The legal entity, registration number and privacy contact are placeholders in `OPERATOR` until the owner supplies them. Not reviewed by a lawyer.
- Gates: tsc clean; vitest 179 files / 1,831 tests; eslint clean on the changed files. Image rebuilt; `/privacy` returns 200 signed out and renders in the browser.

## Live updates on Trials, Academy and Contacts (2026-12-10)

- Migration 098 adds the Trials, Academy and Contacts tables to the `supabase_realtime` publication. `useTableRefresh` (`src/hooks/use-table-refresh.ts`) subscribes a page to its tables and reloads its data 400 ms after a change; realtime applies each table's account-member SELECT policy, so only the user's own account triggers reloads. Inbox, notifications and presence were already live.
- Live check in the browser: a row inserted from outside the page appeared on Academy → Areas and on Contacts without a reload, and disappeared again when deleted. The Trials page loaded with no console errors; a live booking change on it was not exercised (same hook). Test rows removed.
- Gates: tsc clean; vitest 179 files / 1,831 tests; eslint clean on the changed files; verify-clean-migrations 96 migrations, all fixtures and both race checks passed. Image rebuilt; WAHA not touched.

## Knowledge base in Academy (2026-12-10)

- **Academy → Knowledge → Knowledge base** (admins): list with search and category filter; add, edit and delete documents with a category (FAQ, Policy, Class info, General), a language tag (any, English, 中文, Malay) and an "AI uses it" switch. Updates live. The Notion importer moved beside it as "Notion import".
- Migration 099: the new document fields; `match_ai_knowledge_fts` and `match_ai_knowledge_semantic` skip disabled documents and the FTS result now carries the document title; `ai_test_questions` with `claim_ai_test_question`, `finish_ai_test_question` and `get_agent_test_context` (the account part of the agent context, without a customer).
- **Try a question**: an admin's question is queued (100 per account per day, enforced by a database trigger so the REST API cannot bypass it) and answered by the conversation worker with the real Hermes agent, live sessions, pricing and enabled knowledge. Nothing is sent and no conversation, draft or memory is written; Hermes stays reachable only from the worker. The page shows the reply, a handoff if the agent would hand off, and which documents were used. One immediate retry on a rejected model turn; the failure reason (never the question) is logged.
- AI Agents → Setup: the upstream auto-reply switch is shown off and disabled (the server already ignored it with upstream senders off), and its knowledge card is replaced by a link to the Academy page.
- Live checks: a Chinese sibling/what-to-bring question was answered in Chinese from the Notion trial document in 4 s (the first attempt, before the retry existed, failed); with that document switched off, an English question matched nothing and the agent handed off. Add/patch/delete with the new fields and a refused unknown category checked through the API. Test questions and the temporary document were removed.
- Gates: tsc clean; vitest 181 files / 1,839 tests; eslint 0 errors; verify-clean-migrations 97 migrations, all fixtures (knowledge fixture extended) and both race checks passed. App and worker images rebuilt; WAHA not touched.

## Knowledge search by meaning, templates, phone layout, lint (2026-12-10)

- **Search by meaning**: the WhatsApp agent and the test box used keyword search only; the upstream semantic search was never on the agent's path. The worker now asks the app (`POST /api/internal/knowledge`, `x-cron-secret`), which runs semantic + keyword search when the account has an embeddings key and keyword only otherwise; if the app does not answer, the worker searches by keyword itself. Admins turn it on in Academy → Knowledge base with an OpenAI key, which is checked with one embedding, stored encrypted in `app_private.account_embeddings_keys` (migration 100, admin or service role only) and followed by a re-index. Not yet on: no key is set.
- **Templates**: six bilingual question templates (venue & parking, absence & make-up, weather, payment, changing class, what to bring) were added switched off, with every answer left "to fill in". The AI does not see them until an admin fills one in and switches it on.
- **Dialog**: add, edit (title, category, language, on/off) and delete clicked through in the browser and checked in the database; the temporary document was removed. Row actions now name their document for screen readers.
- **Phone width (375 px)**: Dashboard, Inbox (empty list only; no local conversation to open), Contacts, Trials, Academy sessions and knowledge base, AI Agents: no sideways scroll. The knowledge table hides category, language and date on phones so the switch and actions stay on screen.
- **eslint**: 44 warnings → 0. Unused imports/variables and stale directives removed; `t`/`tQuote` (stable from next-intl) added to hook dependencies; intentional patterns (once-on-mount loads, full reloads after sign-in/out, WhatsApp avatar `<img>`) marked with a reason; `_`-prefixed parameters allowed. Flows, Automations, Broadcasts and AI Agents load their data once.
- Live checks: the worker reached the internal route (200, wrong secret 401); a Chinese test question was answered DONE through it with the Notion trial document as source.
- Gates: tsc clean; vitest 182 files / 1,843 tests; eslint 0 problems; verify-clean-migrations 98 migrations, all fixtures (knowledge fixture covers the key functions and the daily cap) and both race checks. App and worker rebuilt; WAHA not touched.

## Embeddings through OpenCode Go (2026-12-10)

- The embeddings endpoint is now `EMBEDDINGS_API_URL` (OpenAI-compatible; empty = OpenAI). Compose defaults it to OpenCode Go, `https://opencode.ai/inference/go/openai/v1/embeddings`, which serves the same `text-embedding-3-small` (1536 dimensions) at list price ($0.02 per 1M tokens, no Go discount, per opencode.ai/docs/console/go). The Academy field asks for an OpenCode Go key.
- Checks: vitest for src/lib/ai and src/app/api/ai (28 files / 182 tests, including the new URL test), tsc and eslint clean. The endpoint answers 401 without a key. Not checked: a real Go key, and that Go returns 1536-dimension vectors.
- Deployed with the reply-model change below.

## Reply model chosen in settings (2026-12-10)

- Academy → AI settings → "AI reply model": Default (the Hermes config, DeepSeek `deepseek-flash`), OpenCode Go or DeepSeek, plus a model id. For OpenCode Go the id field suggests models from Go's public list (`/api/academy/models`, embedding and decision models left out). Stored in `business_settings.agent_provider` / `agent_model` (migration 101).
- The worker reads the setting each turn and sends `provider` and `model` with the Hermes request, for WhatsApp replies and the test box alike. Source check of the pinned Hermes v1.0.0 (`gateway/platforms/api_server.py`, `_select_agent_runtime`): a per-request provider/model applies when the session has no override (each turn uses a fresh session), and a named provider without credentials fails closed, so the turn hands off to staff. `opencode-go` is a Hermes built-in provider reading `OPENCODE_GO_API_KEY`, now passed to the Hermes container.
- Checks: tsc clean; vitest 182 files / 1,845 tests (new: the model is sent when chosen and omitted by default); eslint 0 problems.
- Deployed after the owner approved starting Docker (all containers had stopped about 8 hours earlier; they were started again, WAHA session `default` came back WORKING without a new QR scan). Migrations 100 and 101 applied; verify-clean-migrations: 99 migrations, all fixtures and both race checks passed. App and worker rebuilt; Hermes recreated with `OPENCODE_GO_API_KEY` wired (still empty).
- Browser: the settings section lists 32 OpenCode Go models. With OpenCode Go / `deepseek-v4.1-flash` and no key, Hermes refused ("No usable credentials found for provider 'opencode-go'") and the test question FAILED, as designed. With DeepSeek / `deepseek-flash` chosen per request, a Chinese trial question was answered DONE. An unknown provider is refused (400). The setting was put back to Default and the test questions removed.
- Not checked: a real OpenCode Go key (none provided), for replies or embeddings.


## Trial reminders and trial dashboard (2026-12-10)

- Owner request lifts SPEC Q17 for day-before reminders only. Migration 102: `queue_trial_reminders()` queues one `TRIAL_REMINDER` per confirmed trial tomorrow (booked before today) into the AI reply outbox from 10:00 Kuala Lumpur time, in the customer's memory language (en/zh/ms). The outbox gives routing, Inbox persistence, skip on admin takeover and an action item on failure. A chat an admin owns, or a student without a conversation, raises `TRIAL_REMINDER_MANUAL`. The worker polls every 5 minutes. Reminder text is fixed in SQL (not yet editable in Academy). On Meta, a free-text reminder outside the 24-hour window will fail and raise an action item; WAHA has no window.
- Sidebar hides Pipelines, Broadcasts, Automations and Flows; dashboard KPIs show trials booked and no-show rate, and a card lists upcoming trials and trials needing a coach (`src/lib/dashboard/trials.ts`).
- Gates: `scripts/verify-clean-migrations.sh` passed incl. new `supabase/ci/verify-trial-reminders.sql`; `npx tsc --noEmit` passed; `npx vitest run` 183 files, 1,846 tests passed; `npx eslint src` exit 0. Migration applied to the local stack; app and worker rebuilt, worker healthy; dashboard checked in the browser (setup state, empty trial list, New menu). Not checked: the KPI row with real conversations, a live reminder send.

## WAHA status, setup checklist, editable reminder, reminder status (2026-12-10)

- `/api/whatsapp/health` falls back to the account's customer WAHA session when Meta is not set up (`WORKING` → connected); the dashboard chip shows "Connected (WAHA)" and links to Academy → Connections. The setup checklist drops the Meta template step and counts a working WAHA session as connected.
- Migration 103: `business_settings.trial_reminder_template` (per language); `queue_trial_reminders(p_defaults, p_now)` takes the defaults from `DEFAULT_REMINDERS` in `confirmation-template.ts`; `trial_reminder_statuses()` feeds a reminder badge on the Trials page. Academy → Settings has a "Day-before reminder" editor with fields `{name} {student} {date} {time} {venue} {class}`.
- Gates: `scripts/verify-clean-migrations.sh` passed (reminder fixture extended: saved template, statuses, account scoping); `npx tsc --noEmit` passed; `npx vitest run` 183 files, 1,846 tests passed; `npx eslint src` exit 0. Migration applied locally; app and worker rebuilt, worker healthy; browser: health API returns WAHA connected, reminder editor and Trials page render, no console errors.

## Review fixes and trial workbench (2026-12-10)

- Reviewed base `403d7b1` with a clean working tree. Implemented the changes in the local working tree. The running stack, live database, WAHA session and provider configuration were left as they were.
- **Trials** now opens with a workbench for attendance, coach assignment, manual reminders, delivery problems and completed tasks. Tasks link to the relevant booking or Inbox conversation when available. Completed attendance and manually resolved items show their history.
- **Migrations 104–112** add immutable inbound confirmation proof, protect chat attachment objects, audit API-key ownership takeovers, fence reminders by booking and session revision and Kuala Lumpur business date, atomically replace knowledge chunks, aggregate trial KPIs and expose protected queue metrics. Existing trusted confirmation events are not reconstructed from editable message history. Older queued reminder text without version evidence is replaced with a manual follow-up for staff.
- Meta and WAHA both check whether a queued reply is still wanted immediately before sending. A reminder outside the Meta service window becomes a manual task. Academy provides a sample reminder preview. The new storage route preserves authenticated access to migrated attachment links and supports scoped API-key downloads for attachments linked to messages.
- The local migration suite passed against a disposable database. It replayed 110 migrations, ran all 13 SQL checks and passed the booking and AI-budget concurrency checks. The workbench browser preview used synthetic data and verified filtering, booking/chat link targets, marking a task done, history attribution and the 375 px layout.
- Encrypted local backup and replica checksum checks passed with synthetic input. Production activation, actual Meta/WAHA delivery, the real Notion/FAQ data, the off-host replica destination and external alert scheduling remain external acceptance items. See the [runbook](runbook.md#queue-monitoring-and-backup-replication).
- Final code gates on the updated tree above `403d7b1` passed: `npm run typecheck`, `npm run lint`, `npm test` (186 files, 1,849 tests), `npm run build`, `git diff --check`, backup and migration script syntax. The dependency manifest passed an offline `npm ci --dry-run` check. GitHub CI itself was not triggered because nothing was pushed.

## Trial booking filters, workbench outcomes and phone search (2026-12-10)

- Trials filters booking status, Malaysia session date, venue and reference before pagination. Create and reschedule use account-scoped, paginated options for students and future trial sessions.
- Inbox can locate existing conversations by contact phone or a numeric WAHA phone address, including common Malaysian formats. Phone results use the existing status, unread and contact-tag filters. WAHA opaque LIDs are excluded from phone matching.
- Workbench updates for manual reminders and delivery issues store the outcome, note, operator and timestamp. Follow-up is shown in history and keeps the task open. Contacted and delivery confirmed close the task.
- Checks on the working tree above `403d7b1` passed. `npm run typecheck`, `npm run lint`, `npm test -- --maxWorkers=4` (186 files, 1,851 tests), `npm run build`, and `git diff --check`. `sh scripts/verify-clean-migrations.sh` replayed 112 migrations and passed 14 SQL fixtures and both concurrency checks. The new SQL fixture covers account isolation, Meta and WAHA phone matching, LID exclusion, permissions and open-to-completed task history.
- Browser acceptance used synthetic data and covered phone search combined with Unread and Tags, opening a match, booking status filtering, student and reschedule pickers, and saving a follow-up note in history. Migrations 113 and 114 were exercised in the disposable database. The live CRM and WhatsApp session were not deployed or used for acceptance.

## Follow-up to code review (2026-12-10)

- WhatsApp image, video and document templates read uploaded samples from private account storage when submitted or edited. Template sends generate a short-lived link for Meta. Migration 108 rewrites existing template references when the stored object belongs to the same account.
- A skipped reminder for a future, confirmed trial creates one open manual task for the current session. Inbox phone search applies the selected state, tags and company before limiting results. The migrations workflow invokes its checked-in script with `sh`.
- Verified working-tree changes above `403d7b1` with `npm run typecheck`, `npm run lint`, `npm test -- --maxWorkers=4` (186 files, 1,854 tests), `npm run build`, `git diff --check` and `sh -n scripts/verify-clean-migrations.sh`. `sh scripts/verify-clean-migrations.sh` replayed 112 migrations and passed 14 SQL fixtures plus two concurrency checks. The new cases cover private and legacy template attachments, cross-account rejection, manual fallback after a session revision, and Inbox matches beyond the unfiltered cutoff.
- Playwright verified with synthetic responses that entering a phone prefix, choosing Unread and applying the Trial tag refreshes the results and opens the matching conversation.
- GitHub Actions and live Meta or WAHA delivery still require separate verification.

## Admin and parent review fixes, local deployment (2026-12-10)

- WhatsApp status: Inbox banner, dashboard context line and Settings tile use `/api/whatsapp/health` (Meta, else the WAHA session), so a working WAHA session no longer reads as "not connected". AI Agents has a header title and says WhatsApp replies are set in Academy → AI settings.
- **Migration 115** adds the venue address and map link to the agent context (confirmation template fields `{address}` `{maps}`) and to the day-before reminder (`{address}` `{maps}` `{reference}`, through a new `render_trial_reminder` overload). A line whose field is empty is left out. The confirmation message has no booking reference yet: the reference is created at commit, after the text is rendered.
- Gates: `npx tsc --noEmit` passed; `npx eslint src --ignore-pattern '**/._*'` exit 0; `npx vitest run --exclude '**/._*'` 186 files, 1,855 tests passed; `sh scripts/verify-clean-migrations.sh` replayed 113 migrations with all SQL fixtures (reminder fixture extended for 115) and both concurrency checks. The external volume's macOS `._*` files break unfiltered lint and test runs; the image was built from a copy without them.
- Local deployment: the live database was at migration 103. After a `pg_dump` backup (session scratchpad, not kept), migrations 104–115 were applied in order at the owner's request; the database held 0 conversations, messages, bookings and queued replies. wacrm and the conversation worker were rebuilt with `--no-deps`; WAHA was not restarted. Browser: dashboard line, Inbox (no banner), Settings "Connected (WAHA)", AI Agents title, Trials workbench and session picker with venue and class. Not checked: a live reminder or confirmation send, venues with real addresses (none entered).

## Default reply model moved to OpenCode Go (2026-12-11)

- Owner request. `infrastructure/hermes-probe.yml` and `hermes/config.artsport-support.yaml`: provider `opencode-go`, model `deepseek-v4.1-flash` (in Go's public model list). Academy → AI settings stays on Default.
- Not live yet: `OPENCODE_GO_API_KEY` is empty and Hermes has not been recreated. DeepSeek direct is out of balance, so the AI cannot reply until the key is added and tested.
- opencode.ai/docs/go (read 2026-12-11): DeepSeek models need the "Global" region enabled in workspace privacy settings. Go is described as designed for coding agents with traffic monitored for abuse, so customer-support use carries a risk of being restricted.
- Checked: pinned Hermes v1.0.0 sends `x-opencode-session`; its base URL answers (400 MissingSessionID without the header). `docker compose config` passes. Not checked: a real reply through Go.

## Small knowledge base is sent whole (2026-12-11)

- Owner decision. Enabled documents totalling at most 20,000 characters (and at most 100 chunks) go to the model with every reply; no search and no embedding call. Larger knowledge bases use the existing keyword/semantic search. `wholeKnowledge` in `src/lib/ai/knowledge-search.ts`; used by the worker, test box, draft, playground and `/api/internal/knowledge`.
- Current size: 7 documents, 2,555 characters. The Academy "Document search" box says search is not needed and hides the key field while the knowledge base is that small.
- Checked: tsc, eslint, vitest 190 files / 1875 tests. Deployed; a test question from the page was answered in 12 s with the one enabled document as its source. Six of the seven documents are blank templates and stay disabled.

## OpenCode Go measurements and fixes (2026-12-11)

- 40 scenarios, both through Go, run in parallel: `deepseek-v4.1-flash` 37/40, model time median 15.9 s, p90 25.0 s; `gpt-6-luna` 38/40, median 9.2 s, p90 15.1 s. Earlier the same day DeepSeek direct: median 4.0 s, p90 8.5 s (35 of the 36 that ran).
- Per call: DeepSeek median 6.9 s, 64 of 71 turns needed two calls (skill read); GPT 2.9 s, 46 of 49.
- DeepSeek's three failures and one of GPT's asked for the parent phone on its own instead of proposing the booking. One rule added to the system prompt and the trial-booking skill; booking-related scenarios then 13/13 on DeepSeek (GPT not rerun, full 40 not rerun).
- The knowledge-base test box now uses the chat worker's 45 s model timeout (was 30 s).

## Skills moved into the system prompt (2026-12-11)

- Owner decision. The five `hermes/skills` files are read by the worker and placed in the system prompt; `platform_toolsets.api_server: []` and the skills mount is gone. `/v1/toolsets` on the pinned image listed 26 toolsets, none enabled. Each turn is one model call.
- The pinned API has no JSON mode and prose answers appeared, so a one-line format reminder follows the data and pictures.
- 40 scenarios on `deepseek-v4.1-flash` through Go with the reminder: 40/40, no retried turns, model time median 7.3 s, p90 14.9 s, max 21.4 s (before: 37/40, 15.9 s, 25.0 s).
- Checked: tsc, eslint, vitest 191 files / 1891 tests. Picture turn: the other session reported one passing on this build (about 6 s, no retry); not rerun here. Not checked: a real WhatsApp message.

## Titles off, shorter price list, cache order (2026-12-11)

- `auxiliary.title_generation.enabled: false` (both Hermes configs): the extra model call per turn is gone (0 title calls in the 40-case run).
- `modelBusiness` sends each price list once with its venues: 142 rows to 12 lists, all 142 prices reproduced; input tokens median 14,140 to 11,835.
- Shared data now comes before the conversation in the model input. Cached input in the 40-case run: median 7%, 28% of all input tokens, 12 of 48 calls almost fully cached (before: median 2%).
- Not achieved: sticky routing. The pinned Hermes derives `x-opencode-session` from each request's Session-Id and ignores `X-Hermes-Session-Key` for this (checked offline against a fake upstream). No supported setting for the built-in provider; reusing the Session-Id would mix chats, so left as is.
- 40 cases on `deepseek-v4.1-flash`: 40/40, no retried turns, model time median 7.8 s, p90 12.5 s, max 22.8 s (no real speed change). After removing the ineffective header: booking, cancel, reschedule and price cases 12/12.
- Checked: tsc, eslint, vitest 191 files / 1892 tests; Hermes and conversation-worker redeployed, /login 200. Not checked: a real WhatsApp message. Nothing committed.

## Hermes lost its settings file (2026-12-11 15:05 to 16:1x UTC)

- Cause: `infrastructure/hermes-probe.yml` was edited (a comment) without recreating Hermes; the single-file mount on the external drive then returned "No such file or directory". Reported by the other session.
- Impact: 0 real chat turns in the window. 17 test calls ran with provider opencode-go, the usual request size and no tool calls; `/v1/toolsets` in the broken state listed none enabled.
- Fix: Hermes recreated; healthcheck added that reads the config; note added to `hermes/README.md`. Rerun: booking, cancel, reschedule and price cases 12/12; no config warnings.

## Faster sends, voice messages, freer wording (2026-12-12)

- Owner decisions. The typing delay now subtracts the time the customer already waited (at least 1.5 s of typing remains; reminders keep the full delay).
- Voice messages are written down by `mimo-v2.6-flash` on OpenCode Go (listed 0-day retention), called by the worker directly; the transcript is saved on the message, shown in the Inbox and read by the reply model. Unclear audio, unknown formats and recordings over about two minutes (400 kB) go to staff. A voice message cannot confirm a booking (confirmation is decided on arrival, from typed text only).
- Thinking must be switched off three ways or the transcript sometimes arrives outside the answer; with all three: 25/25 generated recordings correct (中文, English, Malay, noisy English; noise, silence and a beep gave `[unclear]`). Recordings were synthetic speech, not real parents.
- Tone: prompt asks for natural, varied wording; fixed example sentences removed; the model's own short line may open a booking summary (facts stay server-rendered); handoff notice has three variants per language (migration 124, applied).
- End to end with fake chats (allow-list blocked every send, removed after): spoken 中文 question answered, noise handed off, transcript visible in the Inbox.
- Checked: tsc, eslint, vitest 192 files / 1909 tests, `scripts/verify-clean-migrations.sh`; wacrm and conversation-worker redeployed. Not checked: a real WhatsApp voice note or real send. Nothing committed.
- 42 test chats (two new voice cases) 42/42, no retried turns; after dropping opening lines that ask for the confirm, the booking cases 12/12 and vitest 1911 tests.

## "Typing…" while the answer is worked out (2026-12-12)

- Owner decision: the customer sees "typing…" from the moment the AI starts on a message, not only in the last second or two before sending.
- The worker looks up the chat with `waha_typing_target` (migration 125, applied; AI-handled WAHA chats only) and calls WAHA `startTyping` at once, renewing every 7 s, then `stopTyping` if no reply was staged. When a reply is staged the sender, which polls every second, starts "typing" again and now only adds 0.7–1.5 s.
- Same guards as sending: personal chat ids only (no groups) and the allow-list; off with `WAHA_HUMANIZE=false`. A failure here never delays or fails a reply.
- Checked: tsc, eslint, vitest 193 files / 1920 tests, `scripts/verify-clean-migrations.sh`; worker redeployed; fake voice chat still answered (reply queued, send blocked by the allow-list), fake data removed. Not checked: the indicator on a real phone (a fake chat can never reach WAHA). Nothing committed.

## Meta screens hidden, WhatsApp managed in Settings (2026-12-12)

- Owner decision: hide the Meta (Cloud API) support for now. One switch, `META_ENABLED` in `src/lib/features.ts`, hides the Meta connection form, Templates, template buttons in chats and contacts, button replies, and the coach template fields. The Meta code and data stay.
- WAHA management moved from Academy to Settings → WhatsApp (admins): plain status refreshed every 5 s, linked number, the QR code shown and refreshed by itself while waiting, Start / Restart / Stop / Log out (Stop and Log out ask first). All links point there.
- Checked: tsc, eslint, vitest 193 files / 1925 tests; wacrm rebuilt; desktop and 375 px with the UI test account and simulated session states. Not checked: the real session in this screen (needs the admin sign-in), and Restart / Stop / Log out against the real WhatsApp (not run on purpose). Nothing committed.

## One AI setup, price groups, week view, model picker (2026-12-12)

- Inbox "AI draft" now uses the same model as replies: the request is queued as an `ai_test_questions` row with a `conversation_id` (migration 126, applied), answered by the worker, and deleted. No second API key. The separate AI Agents menu and page are retired (`/agents` goes to Academy → AI settings, where usage is now shown).
- Academy → Pricing groups venues that charge the same (142 rows) and changes one price for a whole group; Schedules shows one venue's week. Both keep "All rows".
- Hidden: API keys (Settings) and the Notion import tab (still linked from Knowledge base).
- Reply model is a list in AI settings: 18 OpenCode Go models, each tried through Hermes on 12 December 2026 (required answer format and reading a picture). Models that train on what is sent are left out. The OpenCode Go key stays on the server (owner decision, 12 December: no key screen). The DeepSeek direct provider is no longer offered.
- Checked: tsc, eslint, vitest 196 files / 1945 tests, `scripts/verify-clean-migrations.sh`; wacrm and conversation-worker redeployed; with the UI test account, choosing `gpt-6-luna` and asking a test question logged `gpt-6-luna` as the model used (set back to default). A fake-chat draft answered with the right prices and was removed. Not checked: price-group save on real data, a draft from a real customer chat, the other 17 models on full booking conversations. Nothing committed.
- 42 test chats on the default model through Hermes: 39/42 on test data saved that morning; the 3 failures used an existing booking for 9 am that day, already started by the evening run (handoff `CLASS_STARTED`, correct). Rerun with the dates a week later: 3/3.

## Academy pages: missing data, coaches in the week view (2026-12-12)

- Venues, classes, coaches and Knowledge base now say what is not filled in (address or map link; description or age range; no coach gets trial notices; documents still holding blank answers), with a way to open those rows.
- Schedules → Week shows each class's coaches; admins add, change or remove them there. "Coach assignments" left the menu and opens from a link under the week (one-off classes are only there).
- An area's code is made from its name and is no longer a column. "Generate next 60 days" is a quiet button (the worker generates hourly; the list already starts from now).
- Checked: tsc, eslint, vitest 196 files / 1951 tests; wacrm rebuilt; with the UI test account, added, changed and removed a coach on a temporary class (removed afterwards), and screenshots at desktop and 375 px. Not checked: coach notices after a change on a real send (the allow-list holds only two numbers). Nothing committed.

## Booking, staff workflows and AI tests · 2026-12-13

Checked the working tree based on `61cbffa` on `artsport/v4`. No live rollout.

- Migration 127 distinguishes everyday agreement to create from action-specific cancellation and rescheduling. Confirmation checks the student identity again and prefixes the committed reference. A missing notification recipient with assigned coaches opens a delivery task. The worker renders venue-scoped QUOTE replies, checks more false success phrases, resets sibling fields and gives explicit instructions for changes.
- Inbox preserves manual text during AI drafting, shows load failures, verifies status writes and links existing students with bookings. Admin closure has one menu with a reopen choice. Staff can review recent messages and handoff reasons. Mobile trials keep all six filters in one horizontally scrollable row, collapse creation and include a Kuala Lumpur today filter.
- Dashboard operational shortcuts and setup counts remain after onboarding. Settings use per-section writes and a shared version. New knowledge starts disabled. Tests can continue from five previous exchanges or use a synthetic booking for the first available session. History is conversational, with no simulated transaction ledger.
- Passed `npm run typecheck -- --incremental false`, `npm run lint -- --ignore-pattern '**/._*'`, `npm test -- --maxWorkers=4 --exclude '**/._*'` (197 files, 1,960 tests), `git diff --check`. Production `npm run build` passed on a clean temporary copy with the installed dependencies and without AppleDouble metadata. Existing warnings include Next middleware deprecation and Vite config loading.
- `sh scripts/verify-clean-migrations.sh` applied 125 migrations in an isolated disposable database. All 16 SQL fixtures and two races passed. A first iteration accepted 对了. The revised predicate passed the negative case. Added checks for action wording, the committed reference and assigned coaches without a notification destination.
- Playwright on a separate local build at 1366 and 375 px using UI test login. Synthetic responses and browser interception covered invalidated session selection, separated reminder payload, knowledge draft default and follow-up, inbox read failure, rejected status write, suggestion replacement and undo, related student and session selection. Temporary server stopped. No real messages, bookings or production settings writes. No new live model, handset, outage or restore acceptance. See TASKS.md for remaining rollout work.

## Agent and Hermes batches A–E · 2026-12-13

Working tree above `61cbffa`, including the uncommitted migration 127 work. No deployment. See [remaining tasks](../TASKS.md).

- Local migration 128 adds per-student scheduling preferences, public staff replies for the same conversation, configurable fallback, async draft versions, lease checks and account-admin activity. Reported model name can be a Hermes alias. A returned completion is not proof of validation, dispatch or delivery. For dispatch rows context_ms is time in queue before the last attempt. The historical 230 s outlier had no other successful AI sends in its interval. No attribution possible.
- `npm run typecheck -- --incremental false`, `npm test -- --maxWorkers=4 --exclude '**/._*'` (198 files, 2068 tests), `npm run lint -- --ignore-pattern '**/._*'`, `git diff --check` passed. `npm run build` passed on the isolated local copy excluding AppleDouble files. Expanded evaluation script subsequently typechecked and linted. `sh scripts/verify-clean-migrations.sh` passed with 126 migrations, 16 fixtures and both races after qualifying an ambiguous column in the new assertion. Tested current and stale lease, dispatch timing and preference retrieval. Disposable metrics were classified alongside non-domain tables for the invitation migration test.
- Two runs of `node --experimental-strip-types --no-warnings scripts/agent-eval/smoke.ts` in a separate temporary source directory using the existing Hermes endpoint. 12/12 synthetic cases passed each time. English and Chinese greetings used 2978/2968 total tokens initially and 832/815 on the short prompt (779 input each). Each sample was one request. Second run ranged from 1.911 to 7.370 seconds. No customer messages, database writes or WhatsApp sends in that harness. A later prompt clarification on preferences and dates and the full catalogue suite remain to be model-tested.
- Local Chromium desktop and 375 px preview with test login and intercepted responses verified fallback control, activity panel, async draft polling with preserved text and undo, comparison, document preview, follow-up, failed writes, family trial picker and one-row scrollable filters. Fixed the browser fixture to include the creation timestamp. Preview stopped. Existing local login returned 200.

## Agent choices, quota and queue separation · 2026-12-13

Working tree above 61cbffa including uncommitted 127–129. Migration 129 adds a worker claim that tries authorised confirmations before counting a model turn. An explicit zero still pauses automation. Separate claim loops process staff drafts and knowledge tests. Sent numbered options persist on the outbox, scoped to the current conversation and ownership version for lookup. An ordinal is resolved against the displayed order and the current session. A selection can only start or update a draft. The latest sent reply must carry options and be less than 24 hours old. Status and combined pricing/time replies use server-rendered data. The 128 date-window predicate was refined before rollout.

- Passed `npm run typecheck -- --incremental false`, `npm test -- --maxWorkers=4 --exclude '**/._*'` (198 files, 2,080 tests), `npm run lint -- --ignore-pattern '**/._*'`, `git diff --check`, and `npm run build` in a clean temporary copy. `sh scripts/verify-clean-migrations.sh` applied 127 migration files including 129, passed 16 SQL fixtures plus both races. Tests include exhausted positive quota versus explicit pause, option order and stale slots, fee and status wording, and split claims.
- `node --experimental-strip-types --no-warnings scripts/agent-eval/smoke.ts` in a temporary worker directory using synthetic inputs and actual Hermes. The first run rejected a booking-status reply. Added STATUS and strengthened the assertion. Final run 14/14, including fees plus two trial options. No database writes or WhatsApp delivery from this script. The full catalogue evaluation and live acceptance remain open.
- Chromium preview with simulated decision event at 1366 and 375 px passed. Temporary server stopped. No rollout.

### Follow-up · selection after quoting and draft recovery

On the same working tree above 61cbffa, pending AI job IDs stay in browser memory, keyed by account, staff and conversation. Returning staff can explicitly resume the job with a fresh ownership and message version check. Reload clears local references. A matching venue/class quote preserves the preceding offer list without extending its 24-hour window. A different quote or unrelated reply invalidates the list.

Repeated typecheck, lint, build, git diff checks and isolated SQL replay as above. 198 files / 2,081 Vitest tests, 127 migrations, 16 SQL fixtures and both races passed. Worker mock verified a Chinese second-choice answer after a fee reply without calling the model. SQL fixture checked matching and mismatched quotes. Chromium 375 px using simulated chat and async responses confirmed one POST across navigation, retained staff text and fetched the original suggestion. Preview stopped. The real model run above predates this follow-up.

## Quality-first context · 2026-12-13

Working tree above 61cbffa. Keep all available sessions and prices for business turns even when a prior area was named. Preserve the five business skills and owner instructions. Only isolated greetings and thanks use the shorter academy voice. The history default is 40 public messages, with AI_CONTEXT_MESSAGE_LIMIT still respected. Token counts are diagnostics. No account quota, pause, message dispatch or deployment changes.

Local Node comparison through the same running Hermes endpoint, using a temporary harness and separate random sessions. Seven synthetic questions, one attempt per version. A forced the full prior prompt and catalogue. B used the previous greeting and area filter. C used the new voice and complete business window. Same synthetic two venues, distinct rates and equipment FAQ. The three greeting/thanks calls averaged 3,384 / 833 / 925 total tokens respectively. All seven combined used 24,218 / 16,817 / 17,146 tokens. These are small samples, not production cost estimates.

- Bukit Mertajam followed by 北海 pricing: A and C returned the expected synthetic Hall B rate. B excluded that venue and could not answer.
- Staff had not confirmed a booking: A and C correctly reported no upcoming confirmed trial. B produced an error without a recorded cause.
- All versions covered the combined session/fee/equipment question and distinguished two children by age. A single generation cannot establish general reliability. Comparison preceded the shared greeting predicate refactor. Added deterministic regression checks for the cross-area context, greeting voice, full rules, history default and override.

Passed npm run typecheck -- --incremental false, npm test -- --maxWorkers=4 --exclude '**/._*' (198 files, 2,084 tests), npm run lint -- --ignore-pattern '**/._*', git diff --check and npm run build in the clean temporary copy. No SQL changes. No customer messages sent.

## 2026-12-13 · Reception, staff brief and quality review

Local working tree above 61cbffa, including the existing uncommitted 127–129 work. Deploy migration 130 after those migrations, then the matching web and worker builds. No live schema, routing or WhatsApp changes made. A code rollback can leave the compatible new fields in place. Preserve reviews and the private functions when rolling back.

- Rebuild advisory family information from this thread's customer text. Retain 20 recent relevant messages plus the latest matching source per supported title and field, each truncated to 500 characters. Staff profiles and booking records remain authoritative. No cross-number lookup or automatic edits to verified student or booking records. Only explicit supported phrases populate structured hints. Relative dates use the Malaysia business date. The full catalogue stays available to the model.
- Handoff proposals can include a staff-only brief. The Inbox links recent text to loaded messages and shows current family, trial and pending draft details separately. Failure or manual takeover can lack a model brief. A review note is associated with the matching handoff decision and ownership version. Never feed the brief or staff corrections back to the model.
- AI activity shows up to 300 events. Total latency starts at first pending CRM receipt and ends at provider acceptance. Receipt timing uses CRM reconciliation time, not handset display time. The 30-day daily table uses all dispatch attempts. Contact conversion counts distinct contacts with an AI attempt followed by a confirmed or completed trial in the window, including staff-assisted bookings. It does not measure causation.
- Automatic screening flags long, repeated or internal-looking replies. Staff score by primary issue. Only the latest review counts. Critical errors score zero. Keep examples anonymous. Replay sends only an explicitly entered example through the existing admin knowledge test quota, never the original chat. No automatic policy changes.
- Clean temporary working copy excluding AppleDouble files, credentials and build caches. npm ci --prefer-offline --no-audit --no-fund, npm run typecheck -- --incremental false, npm run lint, npm test -- --maxWorkers=4 (199 files, 2,097 tests), npm run build with CI public dummy values, git diff --check passed. Initial build without those values failed during Supabase prerender. Worker image import test caught a missing COPY, now fixed. sh scripts/verify-clean-migrations.sh replayed 128 files through 130 and passed 18 fixture/concurrency checks. Includes sibling retention after 25 messages, timing, review write and tenant denial, daily totals and private brief isolation.
- Playwright local component preview with synthetic responses on desktop and 375 px verified filters, scoring, storing an example, handoff display and daily trends. Only the preview favicon returned 404. No live signed-in end-to-end acceptance or real provider latency measurements.

- Real Hermes, synthetic only. Ran the smoke script in a temporary source copy with HTTP transport relayed through the existing worker network using its in-process authorization. Initial 12/14. Missing booking on move and cancellation raised generic errors. The individual retries returned valid but variable NONE replies. Initial errors could not be reproduced exactly. Added deterministic empty status for validated CANCEL or RESCHEDULE intents with no confirmed trial, and tightened both smoke assertions. Tests cover model success wording and accidental create proposals for these intents.
- Three additional synthetic probes returned the corrected ages (12 and 9), the requested BM slot while excluding Butterworth, and a Malay staff brief with the siblings and the unresolved next step. Single runs do not establish production accuracy.
- Final synthetic Hermes smoke with stricter assertions passed 14/14. Single-call range 1.978–9.607 seconds including local relay overhead, excluding CRM debounce and provider dispatch. No live WhatsApp sends, booking writes or deployment.

## 2026-12-13 · Four review fixes after 2f2cd41

Uncommitted tree on artsport/v4 above 2f2cd41. Before the fixes, the numbered choice and English/Malay name cases failed in agent-operations.test.ts. In separate isolated database runs, synthetic lock contention escaped claim_agent_work and one reminder receipt changed two dispatch records.

- Apply 131 after 130. Confirmation runs in a subtransaction so retryable SQL errors roll back only the attempt's booking work. The existing lease failure handler schedules backoff and marks the fifth failure for staff takeover. The fixture forces five lock errors, then checks for a single handoff and no student or booking.
- Dispatch attempts reference a specific outbox row. Reviews and receipt updates use that ID. Historical rows with one candidate can be linked. Ambiguous legacy rows remain unlinked, with uncertain receipts cleared and new reviews blocked. Existing review records remain intact.
- Identifying the first child retains the selected option. Switching to a different child clears it. A bare Chinese name can continue an English or Malay collecting draft when it fills the missing name field and the language matches. The same check runs in automatic replies, draft/test generation and evaluation scripts.

Clean temporary copy without credentials or AppleDouble files. npm ci --prefer-offline --no-audit --no-fund, npm run typecheck -- --incremental false, npm run lint, npm test -- --maxWorkers=4 (2,100 tests in 199 files), sh scripts/verify-clean-migrations.sh (129 migrations through 131, 18 SQL/concurrency checks), npm run build with CI placeholder public values and git diff --check passed. No live migration, deployment, model calls or WhatsApp messages in this round.

## 2026-12-13 · Hermes removed, reply checks and retry reworked

Uncommitted tree on artsport/v4 above 16525e3. Owner decision recorded at the top of SPEC.md. No SQL changes, no deployment, no customer messages, no real-model calls.

- The worker calls OpenCode Go itself (`src/lib/ai/reply-model.ts`, formerly `hermes-reply.ts`): one chat completion per turn, a fresh `x-opencode-session`, no tools. An answer with tool calls, a non-`stop` finish or non-JSON text is refused. Usage now records the real model name instead of `hermes-agent`. `business.phone` (the customer's own WhatsApp number) is masked to its last four digits before it reaches the model; message text is not masked, so a different contact number typed by the parent still reaches it. The five skills were folded into the system prompt; `hermes/`, the Hermes service, probe and network were removed from Compose and the worker image.
- Reply checks: lesson counts and lengths ("每月4堂课，每堂2小时") past-tense questions ("Have you booked…?") and a class called off for a reason ("that class was cancelled due to hall closure") are no longer read as prices or booking claims; "Your class is cancelled." is still refused. New check refuses distance and travel-time claims (a live reply had invented "车程大约 10 分钟").
- Retry: `runModel` now runs the server checks inside each attempt. A refused answer is asked once more with the same model, then handed to staff as `AI_INVALID_OUTPUT` (SPEC §6.5), instead of five queue retries that each spent daily budget before `AI_UNAVAILABLE`. 401/402/403 hand off at once. Attempts record `rejected: <reason>` or `http_<status>`; the AI activity Failures filter includes refusals. `handoff_reason` is plain text (082), so the new code needs no migration.
- Removed the unmounted upstream AI chain: auto-reply, provider adapters, playground, AI config/test/autoreply routes, settings page, thread banner and their messages (`Agents.playground`, `Inbox.aiBanner`, `Settings.aiConfig`, `Handoff`) in all four locales. Inbox drafts are queued jobs only (the 45 s synchronous wait was unused). The worker's knowledge fallback no longer re-reads the whole knowledge base. Reply model settings accept only `opencode-go`.

Passed: npm run typecheck -- --incremental false; npm test -- --maxWorkers=4 --exclude '**/._*' (189 files, 2,030 tests; fewer than before because the deleted code's tests went with it); npm run lint -- --ignore-pattern '**/._*'; npm run build with the CI placeholder Supabase values (the first try without them failed at prerender on /forgot-password, as expected); git diff --check. Not run: scripts/verify-clean-migrations.sh (no SQL changed, and it needs the stopped local database), the real-model smoke, scripts/e2e-local.mjs. A stack started before this change still has a `hermes` container to remove after the new worker is deployed.

## 2026-12-13 · Real-model runs after removing Hermes

Same uncommitted tree. Model `deepseek-v4.1-flash` (account default) called directly on OpenCode Go from the host. Business data read-only from the local database (746 sessions in the next 60 days, 142 prices, 1 enabled knowledge chunk; no venue has an address yet); only the database container was started and it was stopped afterwards. Invented customer messages only; no WhatsApp, no database writes, worker and WAHA not started.

- Smoke, 14 synthetic cases: 14/14, 2.5–8.4 s a call.
- `agent-eval`, 114 cases (43 scenarios, 6 new relative-date cases, 60 short contracts, 5 quotes): 108/114 first. The six failures were the harness's: the quote check required the reply to equal the fee lines exactly (the model may add a line after them), and the existing-booking fixture put 9-year-old Aiden into `s[3]`, today an Adult Class (18+), so staff handoff was right. Fixed both; the 21 affected cases passed 21/21 on re-run, 114/114 overall. Median 6.9 s a turn, p90 16 s, max 70 s.
- Server checks in real use: the distance check refused a travel-distance answer to "nearest venue" in both runs where it came up, and the one retry gave a clean answer. Two answers in 123 calls were refused as claiming a result (vendor spam, "Do not cancel"), both fine on the retry; the refused text was not logged then, so retries now log the first 200 characters. Three 45 s timeouts and one HTTP 502 in about 240 calls.
- Reception pre-read A/B (`NO_RECEPTION=1`): on the same 36 date/area/age cases, 35/36 with and without. The six date cases repeated four times each way: with it every answer had the right date (21/24 as numbered options, the other 3 asked to confirm 12-26 or listed it in prose); without it, "下下个星期六" twice gave 2027-01-02 instead of 2026-12-26 and one Malay reply took Sunday the 13th for Saturday. Decision: keep `reception.ts`; its date, area, age and time filters produce one shortlist together.
- Usage: about 240 calls, 4.12 million tokens (smoke 31k; full run 2.18M; no-pre-read 0.80M; re-run 0.42M; date repeats 0.68M), plus four calls of a first run stopped to raise its time limit.

Harness changes: runs from a `ctx.json` dump without the API (`EVAL_DIR`), with venue address, map link and coach name as the worker sends them (coach phone not exported), prints calls and tokens, `NO_RECEPTION=1` switch. Then npm test -- --maxWorkers=4 --exclude '**/._*' (189 files, 2,034 tests), eslint on the changed scripts, git diff --check passed.

## 2026-12-13 · Deployed 127–131, web and worker on the local stack

Owner asked to deploy. Uncommitted tree above 16525e3, copied without `._*` files, `node_modules`, `.git` or env files to the internal disk and built there (`docker compose … build wacrm conversation-worker`, then `up -d --no-deps --no-build wacrm conversation-worker`).

- Before: the stack had been stopped for about 14 hours; the live database had 126 but none of 127–131. No booking draft awaited confirmation, the one queue row was already complete (revision 18 of 18), no unsent replies. Switches unchanged: worker and dispatch on, upstream senders off, 2 allow-listed chats.
- Backup: `pg_dump -Fc` to `~/artsport-v4-backups/pre-deploy-20261213T233903/` (mode 600, 1.2 MB, `pg_restore --list` reads 124 tables of data, SHA256SUMS beside it). Not encrypted: `scripts/backup.sh` needs the owner's passphrase. Delete or encrypt it once the deployment has proved itself.
- Applied 127, 128, 129, 130, 131 in order as `postgres` with ON_ERROR_STOP; each file is one transaction; all five succeeded. Checked one object from each, and `app_private.is_confirmation('确认😭')` is now true.
- Started db, rest, auth, realtime, storage, imgproxy and api-gw (healthy), removed the `hermes` container and its two empty networks, recreated wacrm and conversation-worker from the new images, then started the existing WAHA container (not recreated). Login page 200; worker health check healthy, no restarts, no Hermes variables, only `OPENCODE_GO_API_KEY` for the model; WAHA session `default` WORKING. One `webhook-replay operation failed: fetch failed` at worker start, before the web app was up; not repeated. No messages, replies or attempts in the first minutes after start.
- Not done: no WhatsApp message was sent or received as a test (channel acceptance is the owner's, from an allow-listed number); WAHA was not recreated, so `waha-egress` isolation is still pending.

Rollback: stop wacrm and conversation-worker, restore the dump into the database (`pg_restore --clean`), and rebuild the previous images from 16525e3 with the old compose files; Hermes would need its config back from Git.

## 2026-12-14 · Model writes options and quotes, server checks them (not deployed)

Owner asked to loosen the limits so replies sound more like a person. Uncommitted, local only; the live stack still runs the 2026-12-13 deployment. Waiting for the owner to review [the sample replies](reply-style-samples-2026-12-14.md) before deploying.

- `OPTIONS` and `QUOTE` replies are now the model's own text. The server no longer writes numbered lines, fee lines or "您想选第几个？". New `src/lib/ai/reply-facts.ts` reads times (9am-11am, 早上9点到11点, 傍晚5点, pukul 9 pagi), dates (12月19日, 19 Dis, Dec 19th), weekdays, 明天/后天/esok/lusa and amounts (RM140, 140令吉, 每月140) from the reply. Every offered session must appear with its start time and venue; each stated time range, date, weekday and relative day must belong to an offered session; choices must come in the order of `action.sessions`, numbered or in prose (the customer may answer "2"); every amount must be in the plans of the quoted or offered class and venue, with the billing cycle its clause names; a quote or `fees: true` must state a price. A mismatch refuses the reply (one retry, with a specific hint, then handoff), as before. Amounts outside `QUOTE`/`OPTIONS` stay forbidden. `extra` was removed from both actions.
- Prompt: the fill-in template, "never write 上午/下午", and "always end by asking which weekday" are replaced (they were owner decisions of 2026-12-11; marked in the code as pending review). The line above a summary may be up to 200 characters and contain numbers other than times, dates and prices; it still may not ask, give the result or claim success.
- Checks: new `reply-facts.test.ts` (50 cases, including wrong date a week off, wrong weekday, wrong order, "tomorrow" not offered, amount in the wrong billing cycle, "每周一次" not read as Monday, "3号场" not read as a date). Targeted run of the six affected AI test files: 265/265. `tsc --noEmit` clean, eslint clean on the changed files, `worker-image.test.ts` 28/28 (Dockerfile now copies `reply-facts.ts`), and the worker loads `agent-turn.ts` under `node --experimental-strip-types`. Full test suite and full eval not run (owner asked for targeted checks only).
- Real model, 8 cases both ways (deployed copy vs this tree, same frozen `ctx.json`): old 8/8, 11 calls, 206k tokens, 1 retry (a Malay reply to a Chinese question); new 8/8, 10 calls, 183k tokens, no retries. Every session the new replies named was checked against the timetable and exists. The eval quote check now compares the quoted class and venue, since the server already refuses wrong amounts.
- Not checked: the class name in a model-written option (the later summary shows the real class); dates written as "this Saturday"/"下个星期六" are checked only by weekday.
- Seen during this work: someone else edited `defaults.ts`, `review.ts`, `activity.ts` and the retry in `conversation-worker.ts` at 23:55–23:58 on 2026-12-13 (not this session); the runs above include those edits.

## 2026-12-14 · Direct worker checks and admin AI activity

Local working tree above `16525e35a5c787d53decfe1131054cb2f1d453ee` on `artsport/v4`. Existing staged Hermes removal and concurrent model-written option and price checks were retained. Final checks include those working-tree edits. No new migration, deployment, real model request, production write or WhatsApp test in this round. The existing web, worker and WAHA services remained up.

- QA-12/13/14/31. Before the changes, nine regression cases failed in the direct reply, worker and operations suites. Fixed masking of structured draft phones and common phone formats in outbound summaries and staff history. Customer-authored text still passes through, including alternate numbers. Excluded sending and failed outbound text from the model history. Reused the stored language when a model error triggers staff takeover. Shared the default model across settings, the API and the worker.
- The v4 worker accepts one corrective attempt with a fixed server hint. No raw rejection text enters the system prompt. Both modern and legacy tool requests are refused. Staff draft proposal checks now run before success is logged. Recorded a separate voice event for each transcription with combined timing and any reported tokens, preserving per-call usage. Lease interruption and timeout have distinct results.
- QA-08/32. The admin-only Academy → AI activity tab separates diagnostics and token usage from editable settings. The old Failures list could show SENT after a failure receipt. The old Slow row showed 0.5 s for a 24.6 s total in the fixture. Rows now show the receipt and duration used by the filter. Added stage and reason filters, retry and fallback views, direct Inbox links and 25-row increments within the existing 300-event limit. The model picker retains a conflicting selection and explains how to fix it before saving.
- Local microbenchmark with Node 26.10.0. A temporary script ran receptionHints, modelBusiness and JSON serialization on 746 synthetic slots and 142 price rows. Three warm-ups and eleven measured iterations per version. Reusing date and time formatters reduced median time from 79.83 ms to 2.95 ms. The serialized 104,710 bytes had identical SHA-256 `e3eec1b161666e3817a7e5763cb73aa2b70dc914ce21e6109a09d4bd906d5096`. Excludes database, model calls, debounce and dispatch.
- Copied the working tree without AppleDouble files, Git, env files, dependency and build caches. `npm ci --prefer-offline --no-audit --no-fund`, `npm run typecheck -- --incremental false`, `npm run lint`, `npm test -- --maxWorkers=4` (191 files, 2,106 tests), `npm run build` with the CI placeholders, `git diff --check` and `git diff --cached --check` passed. Build used the Next.js child process fallback on Node 26 and reported the existing middleware deprecation. Loaded the 28 Worker source files selected from Dockerfile with `ARTSPORT_WORKER_ENABLED=false node --experimental-strip-types src/lib/ai/run-conversation-worker.ts` on the host. No container rebuilt.
- `sh scripts/verify-clean-migrations.sh` applied 129 migration files through 131 in a disposable database, with 16 SQL fixtures and both concurrency checks passing. The running database supplied only the auth and storage schemas.
- Browser evidence used the in-app browser and Playwright on a separate Next.js preview with the real components, test admin and synthetic API responses. In a 375 px viewport the activity heading moved from y=2624 in settings to y=149 in its own tab. The first responsive run identified a 32 px token window selector and a resize could hide the active tab. Fixed both. The final 320, 375, 1024 and 1366 px runs passed without page overflow or exceptions. Verified model conflict, receipt failure, slow total, retries, voice, keyboard expand/escape, review validation and mock save, empty/error/retry states, pagination and trend access. Preview stopped with Ctrl-C, loopback port 13763 closed. No real signed-in writes, physical phone, full screen-reader or live-provider acceptance. Local report with ten synthetic screenshots in the CRM workspace at `output/playwright/worker-ui-2026-12-14/report.html` outside this repository. No live gate advanced.

## 2026-12-14 · Worker status, reply timeline, reception checks and layout

Continued the Codex round that stopped at its usage limit (it had written migrations 132–133, `worker-health.ts`, the worker pulse and one SQL fixture, none of them checked). Local working tree above `16525e3`; the live stack still runs the 2026-12-13 deployment. No migration applied to the live database, no real model request, no WhatsApp message.

- Redis: not needed now. Read-only check of the live queue on 2026-12-14: no pending conversations, dead letters or unknown sends; one fully timed send in seven days (worker wait 225 ms, 17.8 s to provider acceptance). `verify-clean-migrations.sh --queue-burst` on the isolated database: four connections claimed 200 due conversations once each, claim p50 1.85 ms, p95 2.70 ms, max 34 ms, 177 ms in all. The wait is in merging, the model and WhatsApp, not the PostgreSQL queue. Revisit if several hosts run workers or claims reach tens of milliseconds.
- 132: `worker_pulse` (service role; one row per loop, no tenant data), `reception_health(account)` (admin only: loop ages, waiting, writing, to send, exhausted, unverified, AI turns against the daily limit) and `reception_timeline(conversation, attempt)` (admin only: one turn's voice, model attempts, decision, dispatch and receipt; a reminder never borrows a reply's clock; an ambiguous legacy dispatch is shown alone and marked unlinked).
- 133: six fixed checks (`status_en/zh/ms`, `staff_ms`, `enrolled_zh`, `complaint_en`) queued only through `queue_reception_checks`, which refuses non-admins, an overlapping run (PT409) and a batch that would pass the 100-a-day test cap (PT429); a restrictive policy stops forged check rows. Attempts carry `test_question_id`.
- UI: AI activity shows the worker panel and a Timeline button on reply events; Reception checks grades each answer (status questions must return the server's exact STATUS text in that language, the others the expected handoff), polls while running and shows changes from the previous run; Inbox has "AI timeline" for admins; Dashboard Daily work shows the worker line with the setup checks as a status list. Sidebar AI Assistant opens AI activity and the Academy page shows only the AI sections there (title "AI Assistant"), only the catalogue sections otherwise. Removed the Needs staff and Waiting shortcuts, which duplicated the attention tiles below them.
- Checks: fixed the Codex fixture (it put two outbox rows of one chat in PROCESSING at once, refused by `ai_reply_outbox_one_dispatch`); `sh scripts/verify-clean-migrations.sh` then applied all migrations and passed 17 SQL fixtures and both concurrency checks. New `reception-checks.test.ts` (expected texts equal `planTurn` STATUS output; grading) and `worker-health.test.ts` (alerts, 30 s pulse throttle, pulse failure never throws). `npm run typecheck -- --incremental false`, `npm test -- --maxWorkers=4 --exclude '**/._*'` (193 files, 2,115 tests), `npm run lint -- --ignore-pattern '**/._*'`, `git diff --check` and `npm run build` with the CI placeholders in a clean copy without AppleDouble files passed.
- Browser: the in-app browser on the synthetic Next.js preview (loopback port 13763, real components, mocked Supabase client, synthetic dashboard overview) at 375 px and 1366 px: worker panel and its unavailable state, timeline dialog and its empty state, checks with pass/fail/was, refusal message, Dashboard Daily work, Inbox bar, AI Assistant and Academy section split; no page overflow, no console errors. Not checked: real signed-in data, the live model, a physical phone, a screen reader.

## 2026-12-14 · Deployed 132–133, web and worker on the local stack

Owner asked to deploy. Uncommitted tree above `16525e3`, copied without `._*` files, `node_modules`, `.git` or env files to the internal disk and built there with the runbook command split into `build` and `up -d --no-deps --no-build wacrm conversation-worker` (`SUPABASE_DOCKER_DIR=/Users/lwt/artsport-v4-supabase/source/docker`).

- Before: live database at 131 (no `worker_pulses`, no `check_run`). No pending or leased turns, no dead letters, no PENDING/PROCESSING replies, coach notices or tests, no unresolved unknown deliveries, booking drafts only EXPIRED and COMMITTED. Last message 2026-12-13 15:42 UTC.
- Backup: `pg_dump -Fc` to `~/artsport-v4-backups/pre-deploy-20261213T164702/` (mode 600, 1.2 MB, `pg_restore --list` reads 125 tables of data, SHA256SUMS beside it). Not encrypted, like the previous one. Previous images tagged `artsport-v4-wacrm:pre-20261214` (6e5ed75bfe31) and `artsport-v4-conversation-worker:pre-20261214` (b239f60172a4).
- Applied 132 then 133 as `postgres` with ON_ERROR_STOP while the old containers ran (both additive); each committed; the new table, three functions and `agent_attempts.test_question_id` exist.
- Recreated wacrm and conversation-worker from the new images; WAHA and the Supabase services were not touched. Worker healthy, no restarts, no log lines; all five loops wrote heartbeats within seconds, dispatch still on. Login page 200. As the local admin in a read-only transaction, `reception_health` returned zero queues and fresh pulses, and `reception_timeline` returned the latest chat's turn. The served bundle contains the new panels.
- After the owner allowed the test-account sign-in: in the in-app browser as `ui-check@artsport.test` (its own empty account), AI Assistant opened AI activity with all five loops Active and no console errors. Reception checks against the live model: 6/6 passed (three exact STATUS texts in en/zh/ms; HUMAN_REQUEST, EXISTING_STUDENT, COMPLAINT), one call each, no retries, 13,584 tokens, 3–29 s from queue to answer. The Dashboard of that account shows the setup list because it has no WhatsApp; the admin account was not opened. No WhatsApp message sent.

Rollback: stop wacrm and conversation-worker, start them from the `pre-20261214` images (`docker tag` them back to `latest`, then `up -d --no-deps --no-build`). 132–133 can stay: the old web and worker do not use them. A full database restore from the dump is only needed if data went wrong.

## 2026-12-14 · Worker latency: stale leases, provider cache, send pacing (not deployed)

Owner asked to fix and optimise everything found in the worker review ("修复优化全部"). Local working tree above `16525e3`; nothing deployed, no migration on the live database, no WhatsApp message. Live data was read only in read-only transactions (timings, token counts, timestamps; no message text).

- Stale lease (134). A customer message during a turn moves the revision on; neither `finish_pending_conversation` nor `fail_pending_conversation` matched the old revision, so the lease held the conversation until it expired 60 s after the claim and the newer message waited that long. `app_private.release_stale_lease` frees a lease whose token matches but whose revision moved on, with no backoff and the attempt given back; `fail_conversation_work` and `apply_agent_turn` call it when they refuse. The watchdog checks every 2 s instead of 6 s. New fixture `supabase/ci/verify-stale-lease.sql` (stale apply, stale fail, foreign token, current failure keeps its backoff). Static finding; not reproduced on the live queue.
- Provider cache. Probe against OpenCode Go with the live 60-day timetable and a synthetic question, the same request twice: random `x-opencode-session` 0 of 17,319 prompt tokens cached both times; a fixed session 17,280 cached on the second call, allowance 0.00186 → 0.00022, 8.8 s → 6.0 s. The OpenCode Go docs ask for a stable session id per conversation. The worker now sends the first 32 hex of SHA-256 of `artsport-reply:<conversation id>` (random for knowledge tests and voice). Each request still carries the whole CRM history and nothing else; AGENTS.md's "fresh request per turn" holds. Selection hints moved after the business data, searched knowledge after the timetable, the repair hint after the reminder in the user message (the system message no longer changes on a retry; the rules now say lines after the JSON are server notes). `agent_attempts.cached_tokens` (134) records `usage.prompt_tokens_details.cached_tokens`.
- Prompt size, 21-day test context: 51,255 → 46,631 characters by leaving out empty session and venue fields and the MYR currency (timetable 59.7%, rules 19.1%, pricing 15.1%). The per-date session refs stay. A group-plus-date session contract was not adopted: repeat turns are now cached, so it would mainly help first turns at the cost of an output contract change.
- `max_tokens` 4000 on replies. deepseek-v4.1-flash reasons on every reply: 344–690 of 506–846 completion tokens in the probe.
- Sending. `customerWaitedMs` treated any wait over 2 minutes as an unasked reminder, so the customer who waited longest got the full typing delay (the one fully timed live send, 12-13: 4.7 of its 5.1 s send time). Any wait now counts. The 5–9 s gap is per chat; another chat waits 2–4 s after any send (was 5–9 s after every send in the process).
- Compose: `stop_grace_period: 60s` on the worker (Docker's 10 s default could kill a send mid-request; a turn has 52 s, a send up to 30 s).
- A failed turn logs its `attemptFailure` category; it logged "rejected" for every error that was not a timeout.
- Pre-existing, found in the eval: `readAmounts` refused an amount followed by a comma ("Single class is RM40, plus a one-time RM80 registration fee"), so a correct quote was rejected as an unlisted price, retried and then handed to staff. Only a thousands comma ("RM1,200") is refused now; regression test added. Not fixed: "nothing will be cancelled" trips the claims-success guard (a safety check; the production retry carries a repair hint).
- Real-model eval on the host (`EVAL_DIR`, no `SUPABASE_URL`, live 60-day context, synthetic customers; each case now uses its own provider session). New code, thinking on: 110/113, 7 retried turns, 127 calls, 1,088,384 of 1,982,992 prompt tokens cached, model p50 5.7 s, p90 10.9 s. Same code with thinking off (temporary copy, removed): 108/113, 11 retried, p50 2.8 s, p90 4.1 s. Thinking stays on pending the owner. The 18 cases that failed in either run, twice each with thinking on: deployed code in the worker container 16/18 and 16/18 (0 cached, p50 5.9 s); new code 15/18, then 18/18 after the comma fix (60–72% cached, p50 4.5–4.6 s). The failures are the same kinds in both versions (choice order, "claims a result", quote wording).
- Checks: `sh scripts/verify-clean-migrations.sh` applied all migrations through 134 and passed 18 SQL fixtures and both concurrency checks. `npx tsc --noEmit`, `npx vitest run --maxWorkers=4 --exclude '**/._*'` (193 files, 2,120 tests), `npx eslint --ignore-pattern '**/._*'` and `git diff --check` passed. Not run: `npm run build`, a worker image build, SIGTERM drain in a container.

Deploy: back up, apply 134 before the new worker starts (it writes `cached_tokens`; the old worker ignores the column and the functions keep their signatures), then rebuild and recreate only `conversation-worker` with the compose files so the grace period applies. The web app uses none of the changed code paths (its WAHA sends run with humanize off). Rollback: previous worker image; 134 can stay.

## 2026-12-15 · Deployed 134 and the worker on the local stack

Owner asked to deploy. Docker Desktop was not running and every `artsport-v4` container had been stopped (exit 0/137/143) at 2026-12-14 01:11 UTC, so nothing ran for about 28 hours; the last message is from 2026-12-13 15:42 UTC. Started Docker Desktop and only the database first, so the old worker never ran.

- Before: no pending, leased or dead-lettered turns, no PENDING/PROCESSING or UNKNOWN replies, no open booking drafts; 134 absent.
- Backup: `pg_dump -Fc` to `~/artsport-v4-backups/pre-deploy-20261215T054550/` (mode 600, 1.26 MB, `pg_restore --list` reads 126 tables of data, SHA256SUMS beside it). Previous worker image tagged `artsport-v4-conversation-worker:pre-20261215` (a31ffc2e873c).
- Built only `conversation-worker` (0a90fc974407) from a copy without `._*`, `node_modules`, `.git` or env files on the internal disk; the image holds the new code and loads with the worker disabled.
- Applied 134 as `postgres` with ON_ERROR_STOP: `release_stale_lease` exists, `fail_conversation_work` is the new plpgsql version, `agent_attempts.cached_tokens` exists, service role keeps execute, anon has none.
- Started the other services (wacrm after api-gw, whose network it shares), then recreated the worker with the compose files: new image, stop timeout 60 s, healthy, no restarts or log lines, all five loops pulsing with dispatch on. Login page 200. The web image was not rebuilt (unchanged code paths). No WhatsApp message sent; no customer traffic since start, so `cached_tokens` on a live turn is not yet observed.

Rollback: `docker tag artsport-v4-conversation-worker:pre-20261215 artsport-v4-conversation-worker:latest`, then `up -d --no-deps --no-build conversation-worker`. 134 can stay.

## 2026-12-15 · UX fixes from the audit (local, not deployed)

From [the UX audit](ux-audit-2026-12-15.md), items H2–H5, M1, M4, M5:

- Trials: Update starts on Reschedule for a future booking (was Cancel) and on Completed for a past one; Cancel and No show ask first.
- Load failures no longer look empty: the Inbox thread shows "Could not load messages" with Retry; Contacts shows the failure with Retry in the table instead of "No contacts yet".
- Inbox filters: With staff, Open, Pending and Closed moved into a Status menu; on desktop the row wraps so every filter shows, phones keep the one-row scroll.
- Pipelines, Broadcasts, Automations and Flows return 404 unless `ARTSPORT_UPSTREAM_SENDERS=true` (per-request layout gate; deployed value is `false`). Removed the unused dashboard cards that linked there. The Settings rail already hid Templates, Deals and API keys.
- Kuala Lumpur time for message times, day separators and the activity feed fallback (`malaysiaDay`, `malaysiaHourMinute` in `academy/api.ts`); one `RINGGIT` formatter for Academy pricing; `formatCurrency` uses `en-MY`.
- Gates: `npx tsc --noEmit` clean; `npx vitest run --exclude '**/._*'` 194 files / 2,122 tests passed (with `._*` included, 61 AppleDouble files fail to load, unrelated); eslint on the changed files clean. Browser (dev server with public env only, test account): status menu, wrapped row at 1440, one-row scroll at 375, 404 on `/pipelines` and `/broadcasts/new`, Contacts failure row via a simulated 500. Not exercised in the browser: the message-load error and the Trials Update form (the test account has no chats or bookings, and booking APIs need the service key).

## 2026-12-15 · Remaining medium UX items (local, not deployed)

From [the UX audit](ux-audit-2026-12-15.md), M2, M3, M6–M11 (M12, languages, waits for the owner):

- Non-admins see why booking, Update, Take over and Close are missing (Trials, chat family panel, ownership bar).
- Booking from a chat: the toast shows the reference and Kuala Lumpur time, with "Copy for reply" (staff bookings send the parent nothing).
- Sidebar shows the unread chat count (99+), not a dot. Dashboard trial-task buttons show open counts; Delivery issues in red.
- Load failures: shared `LoadError` (server reason + Retry) for Trials bookings, Academy tables and the knowledge base; the Dashboard activity feed shows a failure instead of skeletons forever.
- Bookings table: count beside the title, skeleton rows, dashed empty state, phone is a `tel:` link.
- Fewer requests: the auth init no longer fetches the profile again when the listener already did; Trials no longer reloads the list when the admin role arrives; the workbench reuses the list request for its counts.
- Inbox: J/K move between visible chats, "/" focuses search (ignored while typing or in menus and dialogs).
- Gates: `npx tsc --noEmit` clean; `npx vitest run --exclude '**/._*'` 194 files / 2,122 tests; eslint on changed files clean; `git diff --check` clean. Browser (dev server, public env only, test account): Trials shows the server reason with Retry; Dashboard renders with task counts quietly absent when the API fails; profile and account requests went from two to one per load; "/" moves focus to search. Not exercised: J/K, the booking toast, the bookings table and the non-admin notes (no chats, bookings or non-admin login in the test account; booking APIs need the service key).

## 2026-12-15 · English-only UI (local, not deployed)

Owner decision: the UI ships in English only (audit item M12). Removed `messages/pt.json`, `es.json`, `ko.json` and the tests that only kept them in step with English (`messages.test.ts`, `es-context.test.ts`, `pt-context.test.tsx`). `src/i18n/request.ts`, `src/lib/i18n/translate.ts`, `getDateLocale` and the `@app-messages` alias in `next.config.ts` are fixed to English; `NEXT_PUBLIC_APP_LOCALE` is gone from the Dockerfile, `docker-compose.yml`, `.env.local.example`, the README and `docs/docker.md`. WhatsApp template languages (`es` etc. in the template manager) are unrelated and unchanged.

- Gates: `npx tsc --noEmit` clean; `npx vitest run --exclude '**/._*'` 191 files / 2,092 tests (the 30 removed tests were the parity checks); eslint on `src/i18n`, `src/lib/i18n`, `next.config.ts` clean; `git diff --check` clean. Dev server: Inbox renders from `en.json`, and an API validation error comes back in English through `getT`. `next build` not run: it needs a copy without `._*` files, and `node_modules` is 27 GB (a symlinked copy is refused by Turbopack).

## 2026-12-15 · Low-priority UX items (local, not deployed)

From [the UX audit](ux-audit-2026-12-15.md), the "Low" list:

- Sign-in pages: `name` and `autoComplete` on every field; known Supabase errors rewritten by `authErrorMessage` (`src/lib/auth/auth-error.ts`, with a test), e.g. "Email or password is incorrect.", and the invitation-trigger failure becomes "ask an admin for a new invite link"; error boxes are `role="alert"`; fields 40 px tall on phones; links styled as buttons instead of a button inside a link; the invitation-only page shows the logo. The 404 page's link is a primary button.
- Booking and coach-notice statuses show as words (`statusText`, now in `academy/api.ts`) in the chat family panel and the notice list.
- Removed leftover `dark:` classes and 600 text shades in Academy and Settings; the recording dot uses the destructive colour.
- Deleting a contact note asks first; resending a FAILED coach notice asks too (it may have arrived). Deleted the unused `settings/ai-knowledge.tsx`.
- AI settings show placeholder rows while loading.
- Checked and left: the missing `motion-safe:` prefixes (a global reduced-motion rule in `globals.css` already stops all animation); the sidebar "flash" (the shell shows the auth loading screen first, so the stored width never mismatches); the pipeline stage delete (page hidden); `window.confirm` vs dialogs and the Timetable load order (larger, left for later).
- Gates: `npx tsc --noEmit` clean; `npx vitest run --exclude '**/._*'` 192 files / 2,094 tests; eslint on changed files clean; `git diff --check` clean. Dev server at 375 px: wrong login shows "Email or password is incorrect." in an alert, fields 40 px with autocomplete; signup has no nested link/button; 404 shows a primary button. The logo image does not load on the dev server only (it does on the deployed site).

## 2026-12-15 · Inbox paging (H1, local, not deployed)

The inbox fetched every conversation in one request; PostgREST returns at most 1,000 rows, so older chats vanished without notice, and counts were computed in the browser from that list.

- Migration 135: `inbox_conversations(filter, tags, company, query, after_at, after_id, limit)` returns one page (keyset on the filter's sort time and id; "waiting", "needs staff" and "24h" go oldest customer message first, the rest newest activity first; at most 500). `inbox_conversation_counts(tags, company)` counts every filter. Both run as the caller, so the conversations RLS policy still applies. `inbox_filter_matches` and `inbox_sort_at` hold the rules once; `inboxSortAt`/`sortInbox` in `src/lib/inbox/inbox-filters.ts` mirror them. Text search (name, phone, last message) moved to the server; `%` and `_` are escaped. New index on `(account_id, coalesce(last_message_at, created_at) desc, id desc)`.
- Conversation list: loads 50, then the next 50 when the end of the list scrolls into view ("Load more chats" button as fallback and retry). A resync reloads as many rows as are shown. Rows are sorted in the browser, so a chat with a new message moves up at once (before, it stayed in place until a reload). Filter counts come from the database, recounted 0.4 s after the list changes. The company filter lists companies of contacts with a chat (first 1,000 contacts). Phone-digit search is unchanged.
- Fixture `supabase/ci/verify-inbox-pages.sql`: 120 chats plus one in another account; paging "all" by 50 and "waiting" by 15 returns each chat once, in order, none from the other account; tag filter, a literal `%` search, phone search and counts. A deliberately wrong expected count made it fail.
- Gates: `sh scripts/verify-clean-migrations.sh` (all migrations through 135, every fixture), `npx tsc --noEmit`, `npx vitest run --exclude '**/._*'` 192 files / 2,096 tests, eslint on changed files, `git diff --check`: all passed.
- Applied 135 to the local stack on the owner's request. Backup first: `pg_dump -Fc` to `~/artsport-v4-backups/pre-135-20261215T074210/` (mode 600, 126 tables of data, SHA256SUMS beside it). Applied as `postgres` with ON_ERROR_STOP; the four functions exist, `authenticated` can execute them and `anon` cannot, and the index exists. As the owner in a read-only transaction: 1 chat, counts all 1 / unread 1, the same as a direct count. No data changed; the running web image is not rebuilt, so the deployed inbox still uses the old code. Rollback: drop the four functions and the index (nothing else uses them).
- Browser (dev server on 3100, test account `ui-check`, 120 fake chats added for the check and deleted afterwards; the owner's account untouched): first load 50 rows with counts All 120, Unread 30, Waiting 40; scrolling loaded 100 then 120, each chat once, and the "Load more" button went away. "Waiting for reply" listed 40, longest wait first. Searching "Fake message 115" (not in the first page) found it through the server. All `inbox_conversations`/`inbox_conversation_counts` requests returned 200 with the contact embed.

## 2026-12-15 · Audit P1-1 to P1-5 (local, not deployed)

From [the full-system audit](full-system-audit-2026-12-15.md), done in order P1-5, P1-3, P1-4, P1-2, P1-1. Nothing applied to the live database, no image rebuilt, no WhatsApp message sent.

- **P1-5 WhatsApp session health.** Migration 136 adds `session_status`, `status_since`, `status_checked_at` to `app_private.waha_connections`; `record_waha_session_status` raises one `CHANNEL_DOWN` action after 60 s not WORKING and resolves it on WORKING; `worker_queue_metrics` gains `channelDownCount`, `reception_health` gains `channelDown`. The worker reads `GET /api/sessions/{session}` every 30 s (`createWahaStatusReader` in `waha-send.ts`) and skips AI and coach sends while any session is down (they wait in the queue; nothing is dropped). `/api/internal/worker-health` is unhealthy while a session is down; the dashboard says "WhatsApp disconnected (…), sending paused". A failed poll now logs the error code and message and retries within 15 s (was `[object Object]` and up to 300 s). Fixture `verify-waha-session-health.sql`.
- **P1-3 Phone replies in the Inbox.** `normalizeWahaEvent` keeps the text and time of `fromMe` events. Migration 137: an outbound event with source APP in a chat the CRM knows is saved once as an `agent` message (deduped on the WhatsApp id) and updates the chat preview; the takeover is unchanged. API echoes, unknown chats and events without text save nothing. Fixture `verify-waha-phone-replies.sql`.
- **P1-4 Unconfirmed AI replies.** Migration 138: when a reply turns UNKNOWN (worker result or expired lease) it appears in the chat as a bot message with the new status `unknown` ("Not confirmed" with a tooltip to check the phone). WAHA's API echo with the same text in the same chat (within 30 min of the send start, not already owned by another reply or message) settles it: outbox SENT with the real id, message `sent`, `REPLY_UNKNOWN` resolved. Works whichever arrives first. Never resends. Fixture `verify-unknown-replies.sql`.
- **P1-2 Venues.** `venueAt` ignores words shared with another venue name ("Bukit" alone names neither Bukit Jambul nor CHK Arena, Bukit Mertajam). OPTIONS and QUOTE replies that name a venue not offered are refused; each price after a venue name must belong to that venue's plans.
- **P1-1 Plain replies.** A NONE reply may state only clock times that a session or booking starts or ends at, or that the chat, staff or family history, student preferences or the searched knowledge already give. Otherwise the existing re-ask runs, then `AI_INVALID_OUTPUT`. Vague wording ("about an hour") is not a time.
- Gates: `npx tsc --noEmit` clean; `npx eslint --ignore-pattern '**/._*' .` clean; `npx vitest run --exclude '**/._*' --exclude 'node_modules/**'` 2,107 passed, 1 failed: `/api/ai/usage` "flags truncation" timed out at 5 s under full-suite load (not touched here; passes alone in 3.3 s); `next build` with the CI placeholder env passed; `sh scripts/verify-clean-migrations.sh` all migrations through 138, every fixture, both concurrency checks passed.
- To deploy: back up, apply 136–138, rebuild web and worker. Rollback: 136/137/138 replace functions; restore the 132 `reception_health`, 117 `record_waha_webhook_event`, 087 `expire_ai_reply_dispatches` and 082 `finish_ai_dispatch_work`, drop the trigger `settle_unknown_on_echo`. Revert the `messages_status_check` change only after rows with status `unknown` are updated.
- Not checked: a real disconnect against the running WAHA, a real phone reply and a real UNKNOWN echo (each needs a live send or a session change); P1-1 against real model output (it may refuse replies that quote a time from the system prompt; watch `AI_INVALID_OUTPUT` after deploy).

## 2026-12-15 · Deployed 136–138, web and worker on the local stack

Owner asked to deploy without a backup ("不用备份 继续部署"); no `pg_dump` was taken. Before: live database at 135, no PENDING/PROCESSING/UNKNOWN replies, no leased turns, messages only `sent`/`delivered`. Previous images tagged `artsport-v4-wacrm:pre-20261215b` and `artsport-v4-conversation-worker:pre-20261215b`.

- Applied 136, 137, 138 as `postgres` with ON_ERROR_STOP while the old containers ran; each committed.
- Built `wacrm` and `conversation-worker` from a copy without `._*`, `node_modules`, `.git`, `.next` or env files on the internal disk (runbook command split into `build` and `up -d --no-deps --no-build`), then recreated only those two. WAHA and Supabase services untouched.
- After: worker healthy, 0 restarts, healthcheck exit 0; every loop pulsed within 2 min; session `default` recorded `WORKING` by the new status poll; `channelDownCount` 0, no open `CHANNEL_DOWN`. Login page 200 on 13000; the served bundle contains "Not confirmed". `/api/internal/worker-health` answers 404 because no monitor token is set (by design). No WhatsApp message sent; no live phone reply, disconnect or UNKNOWN send observed yet.

Rollback: `docker tag artsport-v4-wacrm:pre-20261215b artsport-v4-wacrm:latest` and the same for the worker, then `up -d --no-deps --no-build wacrm conversation-worker`. 136–138 can stay with the old images (old normalizer sends no outbound text, so 137/138 add nothing; old worker never calls the 136 functions). With no backup, a data problem can only be repaired by hand.

## 2026-12-16 · Group notification routing (local, base eaf6b12)

- The original schedule matched an active coach. There was no group destination, private opt-in, coach-purpose WAHA session or group allow-list entry. The old unassigned task was not proof that the roster was empty. No original notice was recorded.
- Owner decision superseding Q27 for group use: individual assignment is optional. Migration 139 keeps one group outbox row per revision and event, omits an absent coach name and routes missing destinations to delivery setup. Existing non-group installations retain explicitly opted-in routing. Old open alerts were reconciled without enqueuing historical sends. Locally backed up the affected action/notification tables and prior function before applying 139. Two open tasks reclassified. No original booking was resent.
- Before the change the new unassigned-group case in verify-coach-group.sql failed. sh scripts/verify-clean-migrations.sh passed through 139 including both concurrency checks. npm run typecheck and npm test -- --exclude '**/._*' passed (192 files, 2108 tests). npm run lint encountered 310 AppleDouble parse errors, npm run lint -- --ignore-pattern '**/._*' passed. Bare npm run build lacked Supabase public config. Rebuilt successfully with CI placeholders. git diff --check passed.
- Test account only: replayed the stored, redacted summary and confirmation through apply_agent_turn, claim_agent_work and the booking transaction with no coach assignment. Used dispatchNextCoachNotification and createWahaTextSender against an HTTP receiver bound to 127.0.0.1, verified one group POST and rolled back. Separately exercised duplicate enqueue on the saved test copy and kept one LOCAL TEST ONLY receipt. Test session and group destination did not persist. Playwright verified the updated workbench without the assignment filter and matched the expanded body to the captured request.
- Live acceptance remains open. Configure the authorized group ID, allow-list and COACH_NOTIFICATION or BOTH session before live use. No real WhatsApp messages, fallback sends or changes to real channel settings. Rebuild the web container to publish the frontend changes.
