# Multi-Agent Parallel Execution & Git Worktree Guide

This repository uses a single-branch (`main`) workflow with optional detached Git worktrees (`../hackathon-wt/{core,server,web,ops}`) for parallel development across strict directory boundaries.

## Worktree Commands

- `npm run wt:setup` — create detached worktrees + copy `.env` + `npm ci --prefer-offline`
- `npm run wt:sync` — rebase current worktree onto latest `main`
- `npm run wt:status` — list worktrees, commits, and dirty files
- `npm run wt:clean` — remove linked worktrees before final verification

## Directory Ownership

- **CORE (`packages/core/**`, `data/**`):** Pure TypeScript domain logic (zero network/filesystem IO).
- **SERVER (`apps/server/**`, `scripts/**`):** Hono API, SSE streaming, providers, routing, and verification scripts.
- **WEB (`apps/web/**`):** React Mission Control SPA.
- **OPS (root config & docs):** `package.json`, `Dockerfile`, `.github/**`, `README.md`, `docs/**`.

## Scoped Push Helper

Inside any worktree, finish a milestone cleanly with:

```bash
npm run agent:push -- --agent <core|server|web|ops> --msg "feat(<role>): <summary>" --scoped
```
