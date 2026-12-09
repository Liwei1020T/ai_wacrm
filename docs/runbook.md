# Runbook

Compose files in `infrastructure/`: `compose.foundation.yml` (database, app), `compose.probes.yml` (Hermes, WAHA, worker), `compose.production.yml` (real host: restarts, egress, tunnel). `SUPABASE_DOCKER_DIR` points at the pinned Supabase Docker directory ([setup](foundation.md)). Variables are listed in `.env.example`.

## Local admin account

Local stack only. Email `admin@artsport.test`, account `6f2fe769-343a-4b9d-a4ad-c2906a49b2df` (`ARTSPORT_ACCOUNT_ID`). The password is in `~/.claude/artsport-local-login.txt` (mode 600, outside the repository); never copy it into Git or logs. The older `phase0-bd4dfc42@example.com` account is an empty test fixture with an unknown password.

## Start and stop

```bash
docker compose --env-file "$SUPABASE_DOCKER_DIR/.env" -f infrastructure/compose.foundation.yml up -d --build
```

```bash
docker compose --env-file "$SUPABASE_DOCKER_DIR/.env" -f infrastructure/compose.foundation.yml stop
```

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
- replies only to customers who wrote first, never to groups, and never uses WAHA for coach notifications or broadcasts;
- shows typing before each reply and waits 5–9 s between sends from one worker (`WAHA_HUMANIZE=false` disables this for tests only).

Set the variable in the Compose env file and recreate `wacrm` and `conversation-worker`. Keep volume low: a handful of test chats, no bulk sends, no new number-to-number first contact. Use a dedicated number for production.

## Going live, in order

Leave `ARTSPORT_DISPATCH_ENABLED=false` until step 5.

1. Model: add the provider to the Hermes support profile, confirm `/v1/toolsets` shows nothing enabled, then load `hermes/skills/`. To enable the read-only MCP server, also put `api-gw` on the `hermes-probe` network and uncomment it in `hermes/config.artsport-support.yaml`.
2. Business data: enter and approve areas, venues, classes, prices, schedules and coaches under Academy.
3. Notion: set `NOTION_TOKEN` (read-only integration, root page only) and `ARTSPORT_ACCOUNT_ID`; sync, review, publish.
4. Channels: connect the Meta test number and coach template; pair a separate WAHA test number under Academy → WAHA connections.
5. Set `ARTSPORT_WORKER_ENABLED=true` and `ARTSPORT_DISPATCH_ENABLED=true`, keep new conversations on HUMAN, and switch single test chats to AI.
6. Domain: set `TUNNEL_TOKEN`, add `--profile tunnel`. Never expose Studio, Hermes or WAHA.

`ARTSPORT_UPSTREAM_SENDERS` stays `false`: upstream Broadcasts, Automations, Flows and built-in auto-reply skip ownership checks.

## When something is wrong

- AI must stop now: set `ARTSPORT_DISPATCH_ENABLED=false` and recreate the worker, or take over single chats in the Inbox.
- A send marked UNKNOWN: check the phone before sending again. It is never resent automatically.
- Bad release: redeploy the previous app image. Migrations are forward-only; to undo data changes, restore a backup into a new database and switch to it after checking.
