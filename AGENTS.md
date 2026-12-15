# Art Sport development instructions

Read [SPEC.md](SPEC.md) v4.0.1 in full before making changes. It governs scope, architecture, business rules and acceptance. Work on the earliest incomplete phase in [the implementation plan and status](docs/implementation-status.md). Record commands, actual outcomes, blockers and the checked commit before claiming a gate passed.

For Phase 0, resolve the gates in [the clean-reset report](docs/clean-reset-report.md) before installing or auditing the foundation. Use the pinned upstream tree and keep its license, migrations, lockfiles, CRM, Auth and Inbox. Give the new Compose project its own database, volumes and secrets. Protect Git history, customer data, credentials, media and WhatsApp sessions.

For messaging and AI work, apply SPEC §§3–6 and §§9–10. wacrm owns ingress, replies and dispatch. The worker calls the reply model directly (Hermes was removed on 2026-12-13): no tools, a fresh request per turn, CRM history as the only context. Enforce ownership, idempotency and booking confirmation in TypeScript and PostgreSQL. Persist messages and side effects at the transaction boundaries in the SPEC.

For knowledge and booking work, apply SPEC §§7–8 and §§11–13. Limit Notion access to the authorized Art Sport page tree through read-only tools. Use approved PostgreSQL records for pricing and booking decisions. Use Asia/Kuala_Lumpur for business dates.

<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->
