# Implementation plan and status

SPEC v4.0.1 applies from Phase 0. The starting wacrm commit is `97f74e0313d2ba6ec81d12f33058e614c6b11377`.

| Phase | Status | Work and exit evidence |
| --- | --- | --- |
| 0 — Clean Reset & Foundation | BLOCKED | Clean reset, upstream audit and isolated local verification passed. The user deferred real model inference and the two WhatsApp test connections. |
| 1 — CRM & Agent Integration | LOCAL_DONE, live BLOCKED | Queue, debounce, outbox, ownership and handoff pass locally. Two real numbers and real Hermes isolation are untested. |
| 2 — Knowledge & Business Management | LOCAL_PARTIAL, live BLOCKED | Admin data and booking transactions pass locally. Notion sync is untested against the real tree; Notion-to-price/schedule mapping is not built. |
| 3 — AI Skills & Automation | LOCAL_PARTIAL, live BLOCKED | Confirmed booking, changes and coach notices pass with a fake model. The real model passes 41 scripted scenarios in en/zh/ms without WhatsApp. Hermes skills stay unloaded by decision (see `hermes/README.md`); MCP is not connected. |
| 4 — Production & Testing | LOCAL_PARTIAL, live BLOCKED | See [QA matrix](qa-matrix.md) and [runbook](runbook.md). No external alerting, scheduled off-site backup, deployment or sign-off. |

Phases 1–4 were built locally at the user's instruction while the Phase 0 external checks stay open. No phase gate is claimed as passed.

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
