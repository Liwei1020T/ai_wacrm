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
- [ ] Fill the legal entity, registration number and privacy contact in `src/app/privacy/page.tsx` (hidden while empty; the sign-in page link is removed until then).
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

## Review fixes and trial workspace (10 December 2026)

- [x] Protect trusted inbound confirmations, chat media access and outbound destinations.
- [x] Revalidate queued trial reminders and apply ownership checks to API sends.
- [x] Add the trial task workspace and wire its booking, Inbox and audit actions.
- [x] Improve worker monitoring, knowledge indexing, dashboard queries and CI.
- [x] Run local checks and record remaining external acceptance.

### Trial operations and Inbox search

- [x] Add server-side booking filters and paginated student and session pickers.
- [x] Add workbench outcomes, notes, and follow-up history.
- [x] Add account-scoped phone lookup with existing Inbox filters.
- [x] Run migration, application, and browser checks.

## Admin and parent review fixes (10 December 2026)

- [x] One WhatsApp status everywhere: Inbox banner, dashboard line and Settings tile read the same health check as the dashboard chip, so a working WAHA session no longer shows as "not connected".
- [x] AI Agents page has its own header title; its description says WhatsApp replies are set in Academy → AI settings.
- [x] Confirmation and day-before reminder carry the venue address and map link; the reminder also carries the booking reference (migration 115). Lines stay hidden until the venue has the data.
- [ ] Fill in the address and Google Maps link for the 19 venues (owner).
- [ ] Booking reference in the confirmation message: it is created when the booking commits, after the text is rendered, so it needs a change to `try_confirm_draft`.
- [x] Applied migrations 104–114 and 115 to the local database at the owner's request (2026-12-10); backup taken first. Trials workbench, session picker and dashboard trial stats load again.

## UI/UX review fixes (10 December 2026)

- [x] Sessions: server-side date, venue and class filters; duplicate Date column hidden. Students: server-side name/parent/phone search.
- [x] Coach assignments: single-session picker covers every upcoming session (paginated, with venue and class); labels name the venue; reference columns wrap instead of truncating.
- [x] Trials: picker labels and empty states with a link to Academy; readable statuses; workbench counts per view and the view kept in the URL (`?tasks=`).
- [x] Dashboard setup: "Add your contacts" replaced by "Add venue addresses". Edit dialog: inline errors, unsaved-change warning; removals name the record. Skip link; Academy rail becomes a strip below 1024 px.
- [x] Gates: tsc, eslint, vitest (incl. new academy route test) passed.
- [x] Rebuild wacrm and check in the browser (done after the Docker restart, 2026-12-10).
- [x] Check the schedules for real duplicates: none (134 active schedules, 134 distinct slots; upcoming sessions all distinct).

## Light only and sidebar toggle (10 December 2026)

- [x] Remove dark mode: light tokens only, header toggle and Settings mode picker removed, a saved "dark" falls back to light.
- [x] New light palette: grey-green canvas, white cards, sidebar and inputs; light-on-dark status colours (300/400 shades) moved to 700.
- [x] Sidebar collapse is one icon button beside the logo (replaces the logo while collapsed).
- [x] Gates: tsc, eslint, vitest 187 files / 1857 tests; rebuilt and checked in the browser.
- Note: the Docker VM (4 GB) went down twice today; raise its memory in Docker Desktop if it happens again.

## UI details (10 December 2026)

- [x] Trials booking and update forms: two rows (student | session, then note | button); the session picker lays its filters out by its own width, so venue and class no longer truncate.
- [x] Inbox: the contact panel shows only once a conversation is open (no second "Select a conversation").
- [x] Removed the unused dark-mode messages (`ModeToggle`, `Settings.appearance.mode/colorMode/useMode/modes`) in en, es, ko, pt.
- [x] Gates: tsc, eslint, vitest 187 files / 1857 tests; rebuilt; checked at desktop and 375px.

## Attachments, media-only messages, unnamed contacts (10 December 2026)

Found so far (not yet changed):
- WAHA ingress (`src/lib/whatsapp/waha-events.ts`) stores any media as the text `[Attachment - open WhatsApp to view]`; media is never downloaded.
- Only chats in `WAHA_CHAT_ALLOWLIST` reach the CRM (2 entries: one phone number, one `@lid` id). The "Unnamed" contact with an empty phone is one of those allowlisted chats, so the unanswered 18:00 messages came from an allowlisted (likely test) chat, not a random parent.
- A `@lid` chat carries no phone number; the contact gets no name because the push name is not stored.
- [x] Attachments: the WAHA webhook copies the file WAHA already downloaded (kept there only 180 s) into `chat-media` and stores an image/video/audio/document message (`src/lib/whatsapp/waha-media.ts`, migration 117). On any failure the text placeholder stays.
- [x] Media-only inbound: already handled in AI mode (hand-off with the waiting notice to the parent and a "Customer needs staff" task). New conversations start in HUMAN mode (`business_settings.new_conversation_mode`), which is why nothing answered; no code change.
- [x] Contact identity: the sender's WhatsApp name fills an empty contact name; the phone is filled from `@c.us` chats or the `remoteJidAlt`/`senderPn` WhatsApp sends for some `@lid` chats, unless another contact already has it.
- [ ] WAHA's LID lookup API needs the NOWEB store (`config.noweb.store.enabled`, `full_sync`), which means recreating the session; not done, to protect the owner's WhatsApp.
- [ ] Live check: the next real attachment from an allowlisted chat should show in the Inbox, and the contact should get a name.
- Gates: tsc, eslint, vitest 188 files / 1862 tests, verify-clean-migrations incl. new 117 checks in `verify-waha-ingress.sql`; migration 117 applied locally; wacrm and worker rebuilt, WAHA untouched.

## Unslop pass (10 December 2026)

- [x] One page title per page (header `<h1>`; removed the duplicate in Settings, Contacts, Notifications, AI Agents).
- [x] Inbox: removed the doodle wallpaper (`public/inbox-doodle.svg` deleted).
- [x] One accent: Settings → Appearance removed, only the Court theme remains.
- [x] Dashboard: no sparklines in stat cards; attention tiles neutral unless late or failed; charts in court green plus a quiet neutral; queue wait times in mono figures.
- [x] Sidebar footer is one row (name, role as text); empty avatar initials fixed (`full_name` can be an empty string).
- [x] Shuttlecock mark for the sidebar, sign-in pages and favicon.
- [x] Copy: Contacts subtitle, AI key description, "wacrm" → "Art Sport CRM", one "Unknown contact" label, pen icon instead of ✨; heading icons in muted colour.
- [x] Default currency MYR (migration 116, applied locally; both accounts moved from USD).
- [x] Gates: tsc, eslint, vitest 187 files / 1855 tests, verify-clean-migrations (114 applied); rebuilt; checked in the browser.

## Layout review fixes (10 December 2026)
- [x] Checkbox root is an inline span: added `inline-flex` so `size-4` applies (contacts checkboxes were 2px wide).
- [x] Contacts header actions wrap on phones instead of running off the screen.
- [x] Dashboard KPI tiles: 3 conversation tiles, then 2 trial tiles (`lg:grid-cols-6`); comparison label wraps instead of truncating.
- [x] Trials: workbench, "Book a trial", Bookings and Coach notifications share one titled panel style (`PANEL_CLASS`, `PANEL_HEADER_CLASS` in `academy/api.ts`); workbench tabs scroll in one row on phones; booking-reference filter wider; Find button matches field height.
- [x] Contacts: Company column removed; empty phone/email/tags show "—".
- [x] Notifications: "Mark all as read" hidden when there are no notifications.
- [x] AI Agents: Provider select full width; Provider, hand-off and usage-window selects show labels instead of raw values.
- Not changed: settings panel description stays at 62ch on purpose (line length). Other `<SelectValue />` uses in automations, flows, broadcasts and templates were not checked.
- Gates: tsc, eslint, vitest 188 files / 1862 tests; wacrm rebuilt; checked in browser at 1440, 1024 and 375.
- [x] Select labels app-wide: Base UI `Select.Value` shows the raw value unless given children. Fixed 10 more selects (broadcast variable type, flow trigger, flow condition subject/operator, tag add/remove, media type, invite expiry, template category/header/button type) and 6 placeholder selects that showed tag/custom-field UUIDs, contact-field keys or `__none__`. The automation timezone select was already correct (value = label). Checked live: template dialog (Marketing, None), invite dialog (7 days). Flow and broadcast builders checked by typecheck only.

## First live AI exchange (11 December 2026, 00:09–00:14 MYT)
- [x] New conversations start in AI mode (Academy → AI settings). The owner's test chat (allowlisted `@lid`) was switched to AI in the Inbox.
- [x] Contact identity filled live: WhatsApp name and phone arrived with the message (migration 117).
- [x] Inbox: from 1024 to 1279 px the contact panel opens over the thread instead of squeezing it to ~200 px; it docks only from 1280 px.
- [x] Fixed: AI replies could not be dispatched (`permission denied for function trial_reminder_current`). Cause: migrations applied locally as `supabase_admin` left 25 functions and 3 tables owned by `supabase_admin`; postgres-owned `claim_ai_reply` could not call them. Reassigned to `postgres` (schema backup in `~/.claude/backups/artsport-schema-20261211-001345.sql`). Apply migrations as `-U postgres`, like `scripts/verify-clean-migrations.sh`.
- [x] First reply sent through WAHA at 00:14:00 (Chinese, asked what the parent wants to know).
- [ ] Worker loop logs only "<name> operation failed" and drops the error, which hid this for hours; log the error message.
- [x] Owner rules (11 December 2026): the model gets each session as weekday + `9am-11am` + date (no raw timestamps, `sessionSlot`), offers weekdays and am/pm only, and gives the date after a weekday is picked. Server-rendered summaries and templates use am/pm in every language (`ampm`). Booking details are asked with a fill-in template (名字 / 年龄 / 家长电话号码 / 家长名字; en and ms versions); a blank phone line means the WhatsApp number. Prompt in `hermes-reply.ts`, reference text in `hermes/skills/artsport-trial-booking/SKILL.md`. Real-model check (zh and en, 3 turns each, no WhatsApp): passed. Worker and wacrm rebuilt.
- Note: the shell's default Node is now 20.19; gates need Node 24.18 (`~/.nvm/versions/node/v24.18.0/bin`).
- [x] Owner rule (11 December 2026): until a weekday is chosen, every reply that offers times ends with a direct weekday question (请问您想选星期几？ / Which day would you like? / Hari apa yang anda mahu?). Real-model check in zh and ms passed; worker and wacrm rebuilt.
- [x] IME Enter (11 December 2026): with a Chinese input method, the Enter that confirms typed letters also sent the message, then the IME wrote the letters back into the box. All 13 Enter handlers (inbox composer, AI playground, create/rename inputs) now skip composing keystrokes via `isComposing` in `src/lib/utils.ts`. Browser check: a composing Enter neither sends nor clears.
- [x] Inbox composer layout (11 December 2026): send button is right of the box (the flex order sat on the button inside GatedButton's wrapper span, so it rendered first); AI-draft hint shows only while the box is empty; phones drop the "(Shift+Enter …)" tip. Ownership bar: icon + status on the left, "Take over"/"Resume AI" plus one "Close" menu (AI answers next / keep a person). Checked at 1440 and 375.
- [x] Close menu reworded: heading "Close this chat. If the parent writes again:" with two options, each icon + title + one line ("AI replies" / "Staff replies").
- [x] Migration 118 (11 December 2026): `app_private.is_confirmation` also strips emoji, so "确认😭" / "CONFIRM 👍" confirm; accepted words unchanged. Fixture `supabase/ci/verify-confirmation-words.sql`. Clean replay EXIT=0; applied locally as postgres.
- [x] Worker loop logs the error message ("<name> operation failed: <message>"). Code + AI tests only; the worker image picks it up at the next rebuild.
- Stopped all artsport-v4 containers on 11 December 2026 (docker stop; containers, volumes and the WhatsApp session kept). To restart: `docker start` the artsport-v4 containers (db first), or rerun the compose `up -d`, then rebuild wacrm + conversation-worker for the worker logging change.
- [ ] Migration 119 (owner decision, 11 December 2026): everyday agreement ("好的", "可以", "ok", "boleh", 👍) confirms; a separate "谢谢" after it does not undo it; SPEC §8.3 updated. Word list and trigger tested on a temporary Postgres 18. NOT yet run (Docker was off): `bash scripts/verify-clean-migrations.sh`, and applying 119 to the local DB as postgres. Do both at next start.

## AI reply review (11 December 2026, code reading only, nothing changed)

- [ ] Replies slow in the live test (about 70 s for one, 2.5 min for a repeated question). Likely cause, not verified: about 150 full session rows per model call against a 30 s timeout and retries.
- [ ] The model sees about 8 days of sessions, not 21: `get_agent_context` stops at 150 rows and there were 1184 sessions per 60 days (estimate from that count).
- [ ] Model failures are still not logged: the earlier logging fix covers the outer loop only; `conversation-worker.ts` swallows the error before `fail_conversation_work`.
- [ ] Stickers, voice notes and photos hand the chat to staff and AI stays off until "Resume AI".
- [ ] Prompt has no tone rules; slot lists are long; booking summary shows start time only.

## 11 December 2026: prompt editing, usage, read-only skills

- [x] BLOCKER: `SUPABASE_DOCKER_DIR` lived in /private/tmp and was cleaned away; the db cannot start. Data volumes are intact. Restore the pinned `docker/` folder (docs/foundation.md) to a durable path and rebuild `.env` from the stopped containers' environment. Do not run `docker compose down` or prune: the containers hold the only copy of the keys.
- [x] Owner instructions editable in Academy → AI settings (migration 120). Code and tests done; migration not yet applied.
- [x] Hermes token usage is recorded for the AI usage page; failed turns are now logged. Not yet deployed.
- [x] Read-only Hermes skills: throwaway-container check (only the 5 skills listed; forced writes staged or refused). With skills on: about 10-11k tokens vs 2k and 1-2 s slower on a tiny data set. Not yet deployed.
- [x] Migrations 119 and 120: clean replay and apply, after the restore.
- [ ] Read-only MCP tools: connect after the restore (needs the app running).
- [x] Restored 11 December 2026: `SUPABASE_DOCKER_DIR=~/artsport-v4-supabase/source/docker`, env and ports identical to the old containers; backups in `~/.claude/backups/` (container env, db dump). Migrations 119/120 applied, wacrm + worker rebuilt, WhatsApp session WORKING. One test question through the real model: 10 s, 54,451 tokens, usage row recorded. 279 trial sessions fall in 21 days but the model gets 150.
- [x] Sessions merged per venue/weekday/time with short refs; cap 150 → 600 (migration 121). Test questions: 8.8-10.2 s, 20-38k tokens (was 54k); a date two weeks out is now answered.
- [x] Model timeout 30 → 45 s; four conversation loops (sending stays one at a time). Not yet tested with several real chats.
- [x] Script login: AI settings save/restore and usage API checked. The two pages were not checked visually.
- [x] No daily AI turn limit unless typed (migration 122; empty = none, 0 pauses).
- [x] Pages screenshotted (AI settings desktop/375, AI Agents setup/usage, inbox); fixed clipped usage-chart axis and stale AI Agents copy.
- [x] unslop pass on AI pages: AI settings grouped into two cards; dead auto-reply controls removed from Agent setup; copy corrected (en/es/ko/pt); knowledge-base test answers collapse; Notion import card. Screenshots at 1440 and 375.
- [ ] Skills mention read-only tools that are not connected (mcp_servers is empty).
- [ ] BLOCKER 2026-12-11 19:37: DeepSeek returns 402 Insufficient Balance; the AI cannot reply until the owner tops up (ran out during the evaluation run). No fallback provider (OPENCODE_GO_API_KEY empty).
- [x] Hermes measured: 63 of 99 turns made a second model call to load skills (median +1.6 s); median first-call cache hit 25% (conversation precedes the stable business data); one extra title-generation call per turn (auxiliary.title_generation.enabled).
- [x] Thinking off tested per request: median 4.0 s -> 1.7 s, but 35/40 with booking/cancel/reschedule misses; thinking on 35/36 that ran (4 cases hit 402). Keep it on; `low` effort not tested.
- [ ] Proposed, not done: inline skill text into the prompt and drop the skills toolset; send stable business data before messages; disable title generation; fallback provider.

## Sign-in logo and UI review (11 December 2026)

- [x] Sign-in pages show the old Art Sport Badminton logo, centred (`public/art-sport-logo.png`); `CardHeader` is a grid, so `justify-items-center` replaced `items-center` on all auth pages. tsc, eslint passed; wacrm rebuilt; login (desktop) and forgot-password (375px) checked in the browser.
- [x] Inbox composer is per chat: unsent text stays with its own conversation; a staged attachment is dropped on switch.
- [x] WAHA chats are not locked by the 24-hour rule; templates, interactive messages and attachments are hidden/disabled (WAHA sends text only). New `GET /api/conversations/[id]/channel`.
- [x] Inbox list shows Staff/AI per chat and has a "With staff" filter. The filter applies to loaded and searched rows; the search RPC still receives `all`.
- [x] Failed text sends have "Edit and resend" (refills the composer; never resends by itself, SPEC §10).
- [x] Tab title shows page name and unread count; Inbox offers "Turn on desktop alerts" while the browser permission is unset.
- [x] `dvh` instead of `h-screen`/`100vh`; app `error.tsx`, `not-found.tsx`; auth inputs are white.
- [x] Tab icon (`src/app/icon.png`) and sidebar use the "AS" mark; the shuttlecock mark is removed.
- [x] Staff screens stay English only (owner, 11 Dec 2026): the Chinese/Malay screens and language menu were built and then removed. Do not add them again unasked.
- [x] Gates 11 Dec 2026 (nothing committed): tsc, eslint, `vitest run` 190 files / 1875 tests passed; wacrm rebuilt, /login 200, no errors in its log.
- [x] Signed-in check with the test account (fake chats, removed after): Staff/AI labels, With staff filter, unread count in the tab title, WAHA vs Meta composer, per-chat draft, Edit and resend refill, sidebar mark, Trials, Academy, 404; no console errors. Not checked: a real send, the desktop-alerts button (pane has notifications denied), the error page.
- [x] Dashboard "reply windows closing" and the expiring filter leave out WAHA chats; the tile shows only when a Meta chat is closing.
- [ ] `scripts/e2e-local.mjs` creates users with `app_metadata.invite_exempt`; migration 097's insert trigger rejects that here (HTTP 500), so the script likely fails.

- [x] 默认模型改为 OpenCode Go（deepseek-v4.1-flash），Hermes 已重建，日志确认 provider=opencode-go。
- [x] 知识库不超过 2 万字符时每次全部带给模型（不用 embedding），已部署并在页面试问验证。
- [x] 经 Go 后模型常单独追问家长电话、不建预约；规则补一句后订课相关 13/13 通过。
- [x] 经 Go 回复变慢：skill 内容并进提示词（Hermes 不开任何工具），末尾提醒只回 JSON；DeepSeek 模型耗时中位数 16s→7s，40/40，无重试。尚未用真实 WhatsApp 消息验证。
- [ ] 知识库 6 份模板仍是「待填写」，owner 填好后勾选 AI uses it。

## Handoff list, pictures, WAHA attachments (11 December 2026)

- [x] "Needs staff": dashboard tile, inbox filter and tag. It ends when staff reply (CRM or phone), close the chat or resume the AI (migration 123, applied; `supabase/ci/verify-needs-staff.sql`).
- [x] WAHA chats send pictures and files (video goes as a file; no voice notes). Checked up to the allow-list block with a fake chat; **no real WhatsApp send yet** — owner to try one picture and one PDF on their test chat.
- [x] Privacy placeholders and the sign-in page link are hidden.
- [x] AI reads pictures; voice, video and files hand over. The first live picture turn answered in prose; fixed in `hermes-reply.ts` with a JSON reminder after the pictures. Re-tested live (fake chat): reply read the words in the picture, about 6 s, no retry.
- [x] Gates: tsc, eslint, `vitest run` 191 files / 1891 tests, `scripts/verify-clean-migrations.sh` (121 migrations); wacrm and conversation-worker rebuilt. Nothing committed.
- [x] Inbox filter menu grouped (All/Unread, Needs action, Status) with a count per filter, a tick on the chosen one, and "Show all chats" when a filter is empty. tsc, eslint, 1891 tests; wacrm rebuilt; checked in the browser with fake chats, removed after.
- [x] Owner asked for side scroll: the filter menu is now one row of buttons with counts that scrolls sideways (mouse wheel works; the chosen one scrolls into view; a fade on each side, the left one only after it moves off the start). tsc, eslint, 1892 tests; wacrm rebuilt; checked at 800 and 1440 wide with fake chats, removed after. Not tried on a touch phone.
- [x] 关掉 Hermes 自动起标题；价格表合并发送（142 条 → 12 组，内容一致）；固定资料排在对话前面。40/40 通过，已部署。
- [ ] 缓存只部分命中（约 1/4 的回复几乎全中）：Hermes 每次发不同的路由值，官方配置改不了；用量很小，暂不处理。
- [x] 回复等待缩短（思考时间算作打字时间）；语音转文字后由 AI 回复，听不清才转人工；说话更自然、转人工话术三种轮换。已部署。
- [ ] 还没用真实 WhatsApp 语音测过：请用测试号发一条语音和一条文字。
- [ ] 用测试号发一条文字，看手机上"正在输入"是不是从收到消息后就一直显示，直到回复出现。
- [x] Owner asked to do the whole UI list (12 December): WhatsApp banner links to the right page; links between the two AI settings pages and from Settings → WhatsApp to WAHA (pages not merged); Deals hidden (still reachable by URL); Notion text without env names; Dashboard tiles wrap, no fractional gridlines, no badge when both periods are empty; hand-over reason and contact name no longer cut off; 28px message actions, names on icon buttons, 12px minimum in the Inbox; edge fade on all sideways tab rows, current Academy section kept in view; empty Academy lists say what to do next; booking form spacing. tsc, eslint, 193 files / 1920 tests; wacrm rebuilt (no other image); checked at desktop and 375px with fake chats, removed after. Nothing committed.
- [ ] 管理员打开 Settings → WhatsApp，确认显示 Connected 和自己的号码。
- [x] Owner asked to see who handles each chat (12 December): a staff reply or “Take over” now assigns the chat to that person if nobody has it (Resume AI releases only your own name); the name shows on the chat list, the bar above the composer and each reply sent from the CRM. Replies typed on the phone are not stored, so they carry no name. tsc, eslint, 194 files / 1927 tests; wacrm rebuilt; takeover checked in the browser with fake chats, removed after. Nothing committed.
- [x] 两套 AI 设置合并（收件箱 AI draft 用同一个模型，不用另外的 key）；价格按组显示和修改；课表周视图；隐藏 API keys 和 Notion import。已部署（迁移 126）。
- [x] AI settings 里可手动切换模型（18 个试过能用、能看图的）。API key 照旧放服务器（按你的决定，网页不放 key 设置）。
- [ ] 换了模型后，先在 Knowledge base 试几个问题，再让它回真实客户。
- [x] Academy 页面：缺资料直接提示、周视图里看和换教练、区域代码自动生成、单复数小问题。已部署。
- [ ] 要你填：6 份空白知识文档、19 个场地的地址/地图链接、班级说明和年龄、教练通知（群或逐个同意）。
