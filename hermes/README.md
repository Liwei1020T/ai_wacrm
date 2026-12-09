# Hermes profile

`config.artsport-support.yaml` is the support profile: no tools, no memory.

The files in `skills/` are the reference text for the agent's rules. They are **not** loaded into Hermes. On the pinned image Hermes shows skills to the model only through the `skills` toolset, which also includes `skill_manage`, a tool that writes skill files. Customer text could then rewrite behaviour for every later chat, so the toolset stays off. The rules that actually run are the system prompt in `src/lib/ai/hermes-reply.ts` and the server checks in `src/lib/ai/agent-turn.ts`. When you change a rule, change it there and here, then run `scripts/agent-eval`.
