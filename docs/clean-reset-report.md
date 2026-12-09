# Clean reset report

**Clean reset passed.** The workspace cleanup ran on 8 December 2026 and the authorized deployment retirement ran on 9 December 2026 (Asia/Kuala_Lumpur).

## Verified paths

| Role | Resolved path | Revision |
| --- | --- | --- |
| Authorized workspace | `/Volumes/TLW/ArtSport/CRM` | Parent directory without Git metadata |
| Previous checkout | `/Volumes/TLW/ArtSport/CRM/art-sport-wacrm` | `059e7e2ff75229c9a0581a46b0f3949aed1d9595`, original branch and upstream remote retained |
| Active v4 checkout | `/Volumes/TLW/ArtSport/CRM/artsport-wacrm-v4` | `97f74e0313d2ba6ec81d12f33058e614c6b11377`, detached at the upstream pin |
| Checkout that supplied the retired Docker services | `/Volumes/ArtSportDev/art-sport-wacrm` | `237beed7e7fc6cccb9c30827eab55da4fed820bb`, original branch retained |

## Inventory and disposition

| Class | Observed and handled |
| --- | --- |
| OLD_PROJECT | Removed `CRM/AI_Support_STACK_SPEC_v3.0.0.md`, the byte-identical `art-sport-wacrm/SPEC.md`, `art-sport-wacrm/docs/upstream-audit.md`, `art-sport-wacrm/docs/phase-1-plan.md`, `art-sport-wacrm/docs/implementation-status.md`, `art-sport-wacrm/tsconfig.tsbuildinfo` and their AppleDouble sidecars where present. Replaced the old Art Sport additions in `art-sport-wacrm/AGENTS.md` and `art-sport-wacrm/CLAUDE.md` with the corresponding upstream files. Removed the old generated `art-sport-wacrm/node_modules` install. |
| UPSTREAM_BASELINE | The old checkout's tracked files now match the pinned upstream tree. Its six tracked differences from its own HEAD are the obsolete documentation changes above. The new checkout came directly from the official GitHub repository and retains its license, tests, workflows, dependencies and lockfiles, migrations and runtime source. |
| NEW_SPEC | Promoted `AI_Support_STACK_SPEC_v4.0.1.md` to `artsport-wacrm-v4/SPEC.md`. SHA-256 `45643960350be97fd41b8f6127a87404b095e5ab9bd2e53a887e42b8f5b2a93d` matched before and after. |
| PROTECTED_DATA | Preserved the old Git history, both local business-data JSON files, Docker bind-mounted database and storage, named volumes including WAHA sessions, and any credentials in the separate deployment. The new checkout contains zero copied old configuration, data or credentials. |
| UNKNOWN | An empty workspace `.claude` directory and an unlabeled stopped Docker test container were left in place. The container lacks the Compose project and checkout labels used to identify the retired service set. |

The old checkout in the authorized workspace contained upstream source plus six Art Sport documentation changes. Its tracked diff contained zero custom backend code, frontend customizations, workflow exports, migrations, tests or dependency changes. Docker identifies the separate checkout as the source of the custom backend, n8n and Redis services. The inspected Docker inventory showed zero Chatwoot containers.

## Docker findings

`docker compose ls -a`, `docker ps -a`, and mount inspection identified 18 running containers and one stopped WAHA container. After authorization, confirmed each container had project label `artsport` and the exact retired checkout as its working-directory label. `docker stop` stopped 18 containers and `docker rm` removed all 19. A subsequent filter for that project returned zero containers. Every pre-existing Docker volume was present after removal, including the WAHA and n8n volumes. PostgreSQL and Storage bind mounts were preserved. The old Compose network remains empty.

## Retired checkout

Cleared the old FastAPI backend, n8n workflow, Redis configuration, custom CRM frontend and routes, tests, migrations, Compose overrides, old documentation and generated caches from the retired working tree. Restored the modified upstream paths to the pinned contents. The two captured WAHA fixtures were moved to a permission-restricted directory outside the checkout. The two old environment files and the database, Storage and snippets directories were preserved. Local Git exclusions keep the retained data outside worktree status. No backup was created.

## Verification

| Check | Result |
| --- | --- |
| `git ls-remote` for upstream HEAD and main | Both reported the pinned revision. |
| Fresh `git clone`, detached checkout, `git fsck --connectivity-only`, `git status --porcelain=v1` | Passed after removing 853 generated AppleDouble metadata files from the new clone, including a stray pack-index sidecar. The pristine tree had 652 tracked files and an empty status before adding v4 records. |
| `git diff --exit-code 97f74e0 --` in the previous checkout | Exit 0. The original branch and revision were retained. |
| Removal of the old dependency install | `rm -r` reported vanished AppleDouble sidecars and returned exit 1. A separate filesystem assertion verified that the entire `node_modules` tree and TypeScript build cache were absent. |
| `git grep` for n8n, FastAPI, Redis and Chatwoot at upstream HEAD | Matches outside the changelog are upstream documentation and comments. No matches in the dependency manifests, lockfiles or Compose file. |
| New checkout status and `git diff --check` at reset | Verified intentional changes were `AGENTS.md`, the AppleDouble ignore rule in `.gitignore`, `SPEC.md` and the two new Phase 0 reports. Whitespace check passed. |
| Retired checkout `git diff --name-only 97f74e0 --` and `git ls-files --others --exclude-standard` | Both empty. Verified old HEAD, protected paths and the two isolated provider fixtures. |

Foundation and integration evidence is tracked in [the implementation plan and status](implementation-status.md).
