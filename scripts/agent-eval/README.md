# Agent acceptance run

The real reply model on OpenCode Go (`OPENCODE_GO_API_KEY`), on the configured model, with real sessions, pricing and knowledge (read-only), and invented customer messages. Nothing is sent to WhatsApp and nothing is written to the database. Confirmation is left to the database fixtures.

```bash
docker exec -i artsport-v4-db-1 psql -U postgres -d postgres -qtAX -v acct=$ARTSPORT_ACCOUNT_ID < scripts/agent-eval/ctx.sql > /tmp/ctx.json
C=artsport-v4-conversation-worker-1
docker exec -u root $C sh -c 'mkdir -p /app/scripts/agent-eval /tmp/agent-test && chmod 777 /tmp/agent-test'
docker cp /tmp/ctx.json $C:/tmp/agent-test/ctx.json
docker cp scripts/agent-eval/agent-eval.ts $C:/app/scripts/agent-eval/agent-eval.ts
docker exec $C sh -c 'cd /app && node --experimental-strip-types --no-warnings scripts/agent-eval/agent-eval.ts'
```

Without the API stack: start only the database, write `ctx.json` into a folder with the first command, and run the script on the host with `EVAL_DIR=<that folder>` and `OPENCODE_GO_API_KEY` but no `SUPABASE_URL`. Knowledge and the chosen model then come from `ctx.json`. `NO_RECEPTION=1` leaves out the reception pre-read so the `date …` cases (relative dates such as 明天 and 下下个星期六) can be compared with and without it. The summary line gives calls and tokens.

Each case uses its own provider session, as the worker uses one per conversation, so later turns of a case are served from the provider's cache. The summary line adds the cached prompt tokens and the model's p50 and p90 time per call.

Take `ctx.json` just before the run: the “existing booking” cases use one of its first sessions, and once that class has started they hand off. Each run is 43 scenarios plus up to six relative-date cases, one or more model calls each. Results are written to `/tmp/agent-test/results.json` in the container.

### Working tree with migration 128

Use the matching web/worker sources and schema in a separate test environment. The expanded evaluator now uses the configured model, shared scope selector and model timeout. There are 43 original scenarios, 60 language variants and up to five quotes based on available venue/class pairs. Use CASES to select a subset. This is a real model run with usage costs. Refresh the read-only context and use only approved data. Keep outputs private. The test harness permits one retry and does not emulate queue retries or a database commit.

For an isolated smoke check, run `node --experimental-strip-types scripts/agent-eval/smoke.ts` where the worker environment and matching source are available. This sends 14 synthetic inputs to OpenCode Go with `OPENCODE_GO_API_KEY`. The output lists case, verdict, milliseconds, total tokens, input tokens and action. It does not connect to the CRM database or send messages.
