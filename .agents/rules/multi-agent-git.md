---
description: Enforces parallel subagent directory ownership, detached git worktrees, and mutex-locked pushes on main.
---

# Multi-Agent Parallel Git & Worktree Rules

1. **Never create or push feature branches.** Always keep `origin` and local branches strictly on `main`. Linked worktrees run `--detach` off `main` so `git branch -a` never gains extra branches.
2. **Respect directory ownership (`AGENTS.md` §2):**
   - `core`: edit ONLY `packages/core/**` and `data/*.json` (pure TS, zero network/FS IO).
   - `server`: edit ONLY `apps/server/**`, `scripts/**`, `docs/API_FACTS.md`, `packages/core/test/fixtures/**`, `data/baked-routes.json`.
   - `web`: edit ONLY `apps/web/**`.
   - `ops`: edit ONLY root config files, `Dockerfile`, `.github/**`, `docs/**` (not `API_FACTS.md`), `.agents/**`, `README.md`, `data/eval/**`.
3. **Never run `git add -A`, `git checkout -b`, or raw `git push` directly.** Commit and push through:
   ```bash
   npm run agent:push -- --agent <core|server|web|ops> --msg "feat(<scope>): <summary>" --scoped
   ```
   - Works from BOTH the main workspace AND any detached worktree (`../hackathon-wt/<role>`).
   - Acquires `<gitCommonDir>/aegis-git.lock`, validates secrets & checks, commits strictly your owned paths, rebases onto `main` when in a linked worktree, fast-forwards `main`, and pushes to `origin/main`.
4. **Pull latest peer commits into your worktree:** run `npm run wt:sync` (rebases cleanly onto `main`) whenever a peer track pushes contracts/endpoints you depend on.
5. **Full cross-workspace gate:** Before join-point commits (P26, P38, P44, P47), omit `--scoped` (or use `--agent all`) so the full `npm run typecheck && npm run lint && npm test` suite runs.
