# Multi-Agent Parallel Execution & Git Worktree Guide

This workspace uses **14 compressed Mega-Phases (M1–M14)** across **isolated detached Git worktrees** (`../hackathon-wt/{core,server,web,ops}`) so 4 parallel chats (and their internal subagents) finish in ~60–90 minutes while sharing one lock-protected `main` branch (`origin/main`) with **zero extra branches**.

## 1. Worktree Commands

| Command             | Effect                                                                                                                                              |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run wt:setup`  | Creates detached worktrees `../hackathon-wt/{core,server,web,ops}` off `main`, copies `.env` if present, and runs `npm ci --prefer-offline` in each |
| `npm run wt:sync`   | Rebases the current worktree (or all worktrees if run from root) cleanly onto latest `main`                                                         |
| `npm run wt:status` | Lists every worktree, SHA, and dirty file count                                                                                                     |
| `npm run wt:clean`  | Removes all linked worktrees and prunes before final submission (M12)                                                                               |

> Linked worktrees run `--detach`, so `git branch -a` always contains **only `main`** and `npm run verify:submission` stays 100% green.

## 2. Parallel Track Map (M1–M14)

| Role     | Worktree Folder                              | Owned Paths                                                                                    | Mega-Phases                                                                               |
| -------- | -------------------------------------------- | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `core`   | `C:\Users\hyder\Desktop\hackathon-wt\core`   | `packages/core/**`, `data/*.json`                                                              | **M1b** → **M2** (4 subagents) → **M3** (4 subagents) → **M4** (4 subagents)              |
| `server` | `C:\Users\hyder\Desktop\hackathon-wt\server` | `apps/server/**`, `scripts/**`, `docs/API_FACTS.md`, `data/baked-routes.json`                  | **M5** (3 subagents) → **M1c+M6** (4 subagents) → **M7** → **M8** (3 subagents) → **M11** |
| `web`    | `C:\Users\hyder\Desktop\hackathon-wt\web`    | `apps/web/**`                                                                                  | **M9** (6 subagents vs mock SSE) → **M10** (live backend + a11y)                          |
| `ops`    | `C:\Users\hyder\Desktop\hackathon-wt\ops`    | Root configs, `Dockerfile`, `.github/**`, `docs/**`, `.agents/**`, `README.md`, `data/eval/**` | **M1** (done) → **M12** (clean+gate+Docker) → **M13** (Cloud Run) → **M14** (submit)      |

## 3. Fast Concurrent Sync & Push (`scripts/agent-push.mjs`)

1. Pull latest peer commits into your worktree before starting dependent phases:
   ```bash
   npm run wt:sync
   ```
2. Inside any worktree, finish each Mega-Phase by running:
   ```bash
   npm run agent:push -- --agent <core|server|web|ops> --msg "feat(<role>): M<n> <summary>" --scoped
   ```
   `scripts/agent-push.mjs` acquires `<gitCommonDir>/aegis-git.lock`, verifies secrets + checks in that isolated worktree, commits strictly owned paths, rebases onto `main`, fast-forwards the main worktree, and pushes straight to `origin/main`.
