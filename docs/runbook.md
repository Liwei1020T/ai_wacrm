# Runbook

Compose files in `infrastructure/`: `compose.foundation.yml` (database, app), `compose.probes.yml` (WAHA, worker), `compose.production.yml` (real host: restarts, egress, tunnel). `SUPABASE_DOCKER_DIR` points at the pinned Supabase Docker directory ([setup](foundation.md)). Variables are listed in `.env.example`.

## Local admin account

Local stack only. Email `admin@artsport.test`, account `6f2fe769-343a-4b9d-a4ad-c2906a49b2df` (`ARTSPORT_ACCOUNT_ID`). The password is in `~/.claude/artsport-local-login.txt` (mode 600, outside the repository); never copy it into Git or logs. The older `phase0-bd4dfc42@example.com` account is an empty test fixture with an unknown password.

## Start and stop

The running stack uses all three files. To update the app and the reply worker without touching WhatsApp (apply new migrations first, as `-U postgres`):

```bash
docker compose --env-file "$SUPABASE_DOCKER_DIR/.env" -f infrastructure/compose.foundation.yml -f infrastructure/compose.probes.yml -f infrastructure/compose.production.yml --profile conversation-worker up -d --build --no-deps wacrm conversation-worker
```

On this Mac the checkout is on an exFAT disk: copy it to the internal disk without the `._*` files and run the command there.

Hermes was removed on 13 December 2026: the worker calls OpenCode Go itself. On this Mac the `hermes` container and its two networks were removed when the new worker went up that night; another host started before then still needs `docker rm -f artsport-v4-hermes-1`.

To stop everything, and to start it again (database first):

```bash
docker stop $(docker ps -q --filter label=com.docker.compose.project=artsport-v4)
```

```bash
docker start artsport-v4-db-1 && docker start $(docker ps -aq --filter label=com.docker.compose.project=artsport-v4)
```

The containers restart by themselves when Docker starts again, unless they were stopped by hand. On battery this Mac sleeps after a minute and replies stop: keep it plugged in with the lid open.

Never use `down -v` or volume pruning: the volumes hold customer data and WhatsApp sessions.

## Checks

```bash
scripts/verify-clean-migrations.sh
```

`scripts/e2e-local.mjs` runs the message-to-booking path with fake model and sender. Local stack only.

## Backup and restore drill

```bash
BACKUP_PASSPHRASE=... scripts/backup.sh /path/to/backups
```

```bash
BACKUP_PASSPHRASE=... scripts/restore-drill.sh /path/to/backups/<timestamp>
```

Backups are not scheduled and are not copied off the machine. Keep the passphrase and the `.env` files (including `ENCRYPTION_KEY`) in a password manager; stored WhatsApp tokens cannot be read without that key. The drill reports four ownership errors for roles that only the full Supabase stack creates.

## Protecting a personal WhatsApp account (WAHA)

WAHA is unofficial and a real account can be banned for automated behaviour. The app therefore:

- ingests and answers only chats in `WAHA_CHAT_ALLOWLIST` (comma-separated `+60…` numbers or chat ids such as `123@lid`); an empty list allows nothing, and other chats are dropped before storage;
- replies only to customers who wrote first and never broadcasts; a coach notice goes to the assigned coach if they agreed to notifications, or to the coach group set in Academy → AI settings when no coach is assigned, and only to allow-listed chats;
- shows typing before each reply and waits 5–9 s between sends from one worker (`WAHA_HUMANIZE=false` disables this for tests only).

Set the variable in the Compose env file and recreate `wacrm` and `conversation-worker`. Keep volume low: a handful of test chats, no bulk sends, no new number-to-number first contact. Use a dedicated number for production.

## Going live, in order

Leave `ARTSPORT_DISPATCH_ENABLED=false` until step 5.

1. Model: set `OPENCODE_GO_API_KEY` for the worker, which sends each turn to OpenCode Go with no tools and no stored history; choose the model in Academy → AI settings. The read-only MCP server is not connected. After changing the model, try a few questions in Academy → Knowledge base before it answers real parents.
2. Business data: enter and approve areas, venues, classes, prices, schedules and coaches under Academy (the pages say what is still missing), and fill in the knowledge templates.
3. Notion, only to import more pages: set `NOTION_TOKEN` (read-only integration, root page only) and `ARTSPORT_ACCOUNT_ID`, then open Notion import from Academy → Knowledge base; sync, review, publish.
4. Channels: pair the WhatsApp number (WAHA) under Settings → WhatsApp: Start, then scan the QR code. The Meta (Cloud API) screens are hidden (`META_ENABLED` in `src/lib/features.ts`).
5. Set `ARTSPORT_WORKER_ENABLED=true` and `ARTSPORT_DISPATCH_ENABLED=true`, keep new conversations on HUMAN, and switch single test chats to AI.
6. Domain: set `TUNNEL_TOKEN`, add `--profile tunnel`. Never expose Studio or WAHA.

`ARTSPORT_UPSTREAM_SENDERS` stays `false`: upstream Broadcasts, Automations, Flows and built-in auto-reply skip ownership checks.

## When something is wrong

- AI must stop now: set `ARTSPORT_DISPATCH_ENABLED=false` and recreate the worker, or take over single chats in the Inbox.
- A send marked UNKNOWN: check the phone before sending again. It is never resent automatically.
- Bad release: redeploy the previous app image. Migrations are forward-only; to undo data changes, restore a backup into a new database and switch to it after checking.

## Investigate a reply in Academy → AI activity

Available with the 14 December web and worker changes. AI settings still controls models and templates. The admin-only activity tab shows the latest 300 events, 25 at a time. The 30-day table has its own window in Malaysia time.

1. Choose Failures and a reason. An attempt can fail before a later attempt succeeds. Retries includes the correction attempt after a rejected reply and any alternate model attempt. Voice note records a transcription attempt per recording, including a second call for an empty transcript. Token usage includes the individual calls.
2. Select Dispatch to check delivery. Accepted means the provider took the message. A later failure is shown as Delivery failed. Delivery unknown needs a check in WhatsApp before considering another send. Open chat leads to the matching Inbox thread. Review reply needs a linked outbox record.
3. Slow shows accepted replies taking more than 20 seconds from the first pending CRM message to provider acceptance. This excludes time to reach the handset. Historical sends without a total display only their dispatch duration. Quality and timing separates voice transcription and reply generation.

## Queue monitoring and backup replication

- The worker checks the last successful poll of each enabled job. A stale job appears in Docker healthcheck output with its name. Inspect `docker inspect --format '{{range .State.Health.Log}}{{println .Output}}{{end}}' artsport-v4-conversation-worker-1`.
- A monitor can call `GET /api/internal/worker-health` with `Authorization: Bearer <WORKER_HEALTH_TOKEN>` using a dedicated random token of at least 32 characters. The response contains aggregate queue metrics without customer details. It returns 503 for dead letters, unresolved unknown deliveries or a queue older than five minutes. Restrict the route to the monitoring network and store the header in the monitor's secret store. Monitor the host and tunnel from a separate machine.
- Schedule `scripts/backup.sh /path/to/local/backups` with the host scheduler. An optional `BACKUP_REPLICA_DIR` points to a mounted off-host directory that already exists. The script copies only the encrypted artifacts, verifies their checksums, then publishes the replica. A missing destination returns a failure while retaining the completed local backup. Configure the scheduler to alert on nonzero exit. Keep the backup passphrase in its secret store.

### Migration 127 rollout

Use a maintenance window. Back up the database and retain the existing images. Check pending change/cancellation summaries and let staff handle outstanding cases. Pause conversation processing before applying `127_booking_confirmation.sql`, deploy matching web and worker images and reload open admin tabs. Leave the WAHA session and volumes in place. Verify a read of settings and the test-question list before enabling processing. Check quotes, booking summaries, handoff and coach notification readiness with test data first.

Creation accepts everyday agreement. For changes use the phrase shown on the latest summary. Cancellation accepts “确认取消”, “CONFIRM CANCELLATION” or “SAHKAN PEMBATALAN”. Rescheduling accepts “确认改期”, “CONFIRM RESCHEDULE” or “SAHKAN PERUBAHAN JADUAL”. Generic acknowledgement alone cannot approve either. Reissue an old change summary if necessary. Do not rely on the old worker prompts after this migration. Keep staff handling active if verification fails.

### Agent operations migration 128

Apply after 127 in an isolated rehearsal first. Back up before rollout. Coordinate worker and web updates as for 127. The new model selection query expects fallback_model. Do not start this worker against an older schema. Verify activity access with admin and non-admin fixtures, create a test-only draft and invalidate it by changing the conversation. Check the queue before allowing auto replies. Fallback is off by default. Enable only a tested alternative on the same OpenCode Go provider. It covers HTTP 429 and 5xx per attempt and shares quota. It cannot restore a lost provider or missing credentials. Roll back to a matched 127-compatible worker and web pair with automation paused, preserving business records.

### Migration 129

Use the same maintenance procedure as for 127 and 128. Apply all three in order before starting the matching worker and its health check. Verify claim_agent_work, agent_offers and claim_ai_task on the isolated stack. A positive daily quota no longer blocks valid confirmations at the limit. Zero remains a pause. Do not run an older worker beside this worker. Pending Inbox draft IDs are held in the current tab until completion or dismissal. After switching chats use Resume AI suggestion. Results expire after ten minutes. A matching quote can preserve the order of the last sent list for up to 24 hours. The old claim API retains the original quota semantics. On rollback pause automation, preserve existing messages and bookings, and review outstanding numbered offers and pending confirmations with staff.
