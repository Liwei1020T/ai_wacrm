# Phase 0 local foundation

Run commands from the v4 checkout. The Compose project is `artsport-v4`. wacrm listens on loopback port 13000 and the official Supabase API listens on loopback port 8000. PostgreSQL, Storage, Realtime, Auth, and the provider probes have no published ports. The foundation is for local verification.

## Version pins

| Component | Pin |
| --- | --- |
| wacrm | `97f74e0313d2ba6ec81d12f33058e614c6b11377` |
| Official Supabase Docker tree | `d9e4f2edffb52821f49641aff85a642a6b615851`; service images come from that revision |
| Hermes | Official Docker Hub `nousresearch/hermes-agent:v1.0.0`, source commit `2e0157dd930767521e3f9ed1a7f61a7b59a0576d`, with image digest in `compose.probes.yml` |
| WAHA | `devlikeapro/waha:noweb-arm-2026.11.1`, NOWEB on ARM64, with digest in `compose.probes.yml` |
| Cloudflare Tunnel candidate | `cloudflare/cloudflared:2026.12.0@sha256:cfe98613e211b393c5dd7dfd7adc4d302a16d87d7601b5f193edf343cc1e0254`; no tunnel deployed |
| Meta Graph API candidate | Upstream hardcodes `v21.0`; pending authenticated verification against a Meta test number |

## Local start and stop

Use a fresh checkout of [official Supabase](https://github.com/supabase/supabase/tree/d9e4f2edffb52821f49641aff85a642a6b615851/docker) at the pinned revision and export its absolute `docker` directory as `SUPABASE_DOCKER_DIR`. Follow the official setup to create a fresh, private `.env` with new Supabase keys. Set the following values in that file. Enable email auto-confirmation only for a disposable local environment.

```dotenv
SUPABASE_PUBLIC_URL=http://127.0.0.1:8000
API_EXTERNAL_URL=http://127.0.0.1:8000
SITE_URL=http://127.0.0.1:13000
ENABLE_EMAIL_AUTOCONFIRM=true
```

Add freshly generated `ENCRYPTION_KEY`, `API_SERVER_KEY`, and `WAHA_API_KEY` to that same file using `openssl rand -hex 32` once for each key. Keep the file outside the application checkout. If BuildKit raises an exFAT extended-attribute error, export `WACRM_BUILD_CONTEXT` pointing to an APFS checkout of the same wacrm pin. On the confined desktop session, exporting `BUILDX_CONFIG` to a temporary writable directory also avoided a write to Docker's user configuration.

```sh
dc() {
  docker compose --env-file "$SUPABASE_DOCKER_DIR/.env" \
    -f infrastructure/compose.foundation.yml "$@"
}
dc config --quiet
dc up -d db auth rest realtime storage api-gw
dc exec -T db psql -XAt -U postgres -d postgres \
  -c "select to_regclass('public.profiles')"
```

If the last command prints an empty line, apply the upstream migrations once on the pristine database. If it prints `profiles`, inspect the existing migration state before applying anything.

```sh
(
  set -e
  for migration in supabase/migrations/*.sql; do
    dc exec -T db psql -Xq -v ON_ERROR_STOP=1 -U postgres -d postgres < "$migration"
  done
  dc exec -T db psql -X -v ON_ERROR_STOP=1 -U postgres -d postgres < supabase/ci/verify-schema.sql
  dc up -d --build wacrm
)
```

Use `dc stop` to stop the foundation and retain its volumes. Use the same command with the probes overlay and profiles selected to stop those services. For the running local instance, `SUPABASE_DOCKER_DIR` is `~/artsport-v4-supabase/source/docker` (its `.env` holds the only readable copy of the keys; never move it back under a temporary folder).

## Agent and channel probes

```sh
probes() {
  docker compose --env-file "$SUPABASE_DOCKER_DIR/.env" \
    -f infrastructure/compose.foundation.yml -f infrastructure/compose.probes.yml "$@"
}
probes up -d hermes waha
probes run --rm worker-probe
probes stop hermes waha
```

The optional conversation worker is disabled during local verification. To build its image and verify that it exits without starting polling or contacting a model, run:

```sh
ARTSPORT_WORKER_ENABLED=false probes run --rm --no-deps --build conversation-worker
```

The worker probe verified Hermes access from a private network using a dedicated key and an empty tool allowlist. The probe network has no published ports or model-provider connection. WAHA starts in a separate private probe network with a fresh session volume. Live model inference on the `artsport-support` profile, Meta test messages and WAHA pairing require authorized credentials and their own network configuration. The scoped Notion source enters Phase 2.
