---
description: Enforces parallel subagent directory ownership and mutex-locked single-branch git pushes on main.
---

# Multi-Agent Parallel Git Rules

1. **Never create or push feature branches.** Always remain on `main`.
2. **Respect directory ownership (`AGENTS.md` §2):**
   - `core`: edit ONLY `packages/core/**` and `data/**` (pure TS, zero network/FS IO).
   - `server`: edit ONLY `apps/server/**` and `scripts/**`.
   - `web`: edit ONLY `apps/web/**`.
   - `ops`: edit ONLY root config files, `Dockerfile`, `.github/**`, `docs/**`, `.agents/**`, `README.md`.
3. **Never run `git add -A` or `git add .` directly during parallel execution.** Always commit and push through `npm run agent:push`:
   ```bash
   npm run agent:push -- --agent <core|server|web|ops> --msg "feat(<scope>): <summary>" --scoped
   ```
   This acquires `.git/aegis-git.lock`, runs scoped typecheck/lint/tests + secret scan, stages strictly your owned paths, commits on `main`, and pushes to `origin/main` safely.
4. **Full cross-workspace gate:** Before join-point commits (P26, P38, P44, P47) or when running sequentially, omit `--scoped` (or use `--agent all`) so the full `npm run typecheck && npm run lint && npm test` suite runs.
