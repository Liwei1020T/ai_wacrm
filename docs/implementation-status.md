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
