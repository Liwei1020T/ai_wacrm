# Agent acceptance run

Real Hermes, on the default model, with real sessions, pricing and knowledge (read-only), and invented customer messages. Nothing is sent to WhatsApp and nothing is written to the database. Confirmation is left to the database fixtures.

```bash
docker exec -i artsport-v4-db-1 psql -U postgres -d postgres -qtAX -v acct=$ARTSPORT_ACCOUNT_ID < scripts/agent-eval/ctx.sql > /tmp/ctx.json
C=artsport-v4-conversation-worker-1
docker exec -u root $C sh -c 'mkdir -p /app/scripts/agent-eval /tmp/agent-test && chmod 777 /tmp/agent-test'
docker cp /tmp/ctx.json $C:/tmp/agent-test/ctx.json
docker cp scripts/agent-eval/agent-eval.ts $C:/app/scripts/agent-eval/agent-eval.ts
docker exec $C sh -c 'cd /app && node --experimental-strip-types --no-warnings scripts/agent-eval/agent-eval.ts'
```

Take `ctx.json` just before the run: the “existing booking” cases use one of its first sessions, and once that class has started they hand off. Each run is 42 scenarios, one or more model calls each. Results are written to `/tmp/agent-test/results.json` in the container.
