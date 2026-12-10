# Multi-Agent Parallel Execution & Git Worktree Guide

Workspace is set up with **6 ultra-fast phases (`F1–F6`)** across detached Git worktrees (`C:\Users\hyder\Desktop\hackathon-wt\{core,server,web,ops}`) on one shared `main` branch.

## Worktree Commands

- `npm run wt:setup` — create detached worktrees + copy `.env` + `npm ci --prefer-offline`
- `npm run wt:sync` — rebase current worktree onto latest `main`
- `npm run wt:status` — list worktrees, commits, and dirty files
- `npm run wt:clean` — remove linked worktrees before final gate (`F5`)

## Fast Finish Track Map

1. **F1 (Closing Now):** Push existing `CORE` (`schemas/mockServer`) + `SERVER` (`infra/budget/hydrogen/probes`), add `.env` + GCP Secret Manager keys.
2. **F2 (`CORE` worktree — 2 subagents):** Geo/Data/Rules/World/Inventory/Motion/Cloudburst + MessageBus & all 4 agents.
3. **F3 (`SERVER` worktree — 2 subagents):** Open-Meteo + Clef + Routing + Decision Engine (`decide()`).
4. **F4 (`SERVER` worktree after `wt:sync`):** SessionManager + Hono API/SSE + Security headers + `cloudburst.integration.test.ts`.
5. **F5 (`WEB` worktree after `wt:sync` -> `OPS` root):** Wire `apps/web` to live SSE/API + `wt:clean` + `npm run build && npm run verify:submission`.
6. **F6 (Cloud Shell):** `bash scripts/deploy.sh` -> smoke test `/demo` & `/live` -> submit Attempt 1.

## Push Rule

Inside any worktree, finish each phase with:

```bash
npm run agent:push -- --agent <core|server|web|ops> --msg "feat(<role>): F<n> <summary>" --scoped
```
