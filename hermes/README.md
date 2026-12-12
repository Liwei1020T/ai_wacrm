# Hermes profile

`config.artsport-support.yaml` is the support profile: no tools, no memory. The running stack mounts `infrastructure/hermes-probe.yml`, which must stay equivalent.

The files in `skills/` are not loaded by Hermes. The conversation worker puts all of them into the system prompt (`src/lib/ai/hermes-reply.ts`), so each reply needs one model call. After editing a skill, rebuild the worker and run `scripts/agent-eval`.

The rest of the system prompt in `src/lib/ai/hermes-reply.ts` and the server checks in `src/lib/ai/agent-turn.ts` still enforce the rules. When you change a rule, change it there and in the skill.

After editing `infrastructure/hermes-probe.yml` (a comment included), recreate Hermes with `--force-recreate`: the running container can no longer read the file and shows as unhealthy.

Voice messages do not go through Hermes (its API takes no audio): the worker sends recordings of up to about two minutes to `mimo-v2.6-flash` on OpenCode Go (`src/lib/ai/voice.ts`) and the reply model reads the transcript.
