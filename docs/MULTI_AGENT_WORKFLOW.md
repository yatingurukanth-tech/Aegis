# Multi-Agent Parallel Execution & Git Worktree Guide

This workspace supports **isolated detached Git worktrees** (`../hackathon-wt/{core,server,web,ops}`) so 4 parallel chats (and their internal subagents) each operate in an isolated working directory while sharing one lock-protected `main` branch (`origin/main`) with **zero extra branches**.

## 1. Worktree Commands

| Command             | Effect                                                                                                                                              |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run wt:setup`  | Creates detached worktrees `../hackathon-wt/{core,server,web,ops}` off `main`, copies `.env` if present, and runs `npm ci --prefer-offline` in each |
| `npm run wt:status` | Lists every worktree, commit SHA, and dirty file count                                                                                              |
| `npm run wt:sync`   | Rebases the current worktree (or all worktrees if run from root) cleanly onto latest `main`                                                         |
| `npm run wt:clean`  | Removes all linked worktrees and prunes before final submission                                                                                     |

> Note: Linked worktrees run `--detach`, so `git branch -a` always contains **only `main`** and `npm run verify:submission` stays 100% green.

## 2. Directory Ownership Map (`AGENTS.md` §2)

| Role     | Worktree Folder          | Owned Paths                                                                                    |
| -------- | ------------------------ | ---------------------------------------------------------------------------------------------- |
| `core`   | `../hackathon-wt/core`   | `packages/core/**`, `data/*.json`                                                              |
| `server` | `../hackathon-wt/server` | `apps/server/**`, `scripts/**`, `docs/API_FACTS.md`, `data/baked-routes.json`                  |
| `web`    | `../hackathon-wt/web`    | `apps/web/**`                                                                                  |
| `ops`    | `../hackathon-wt/ops`    | Root configs, `Dockerfile`, `.github/**`, `docs/**`, `.agents/**`, `README.md`, `data/eval/**` |

## 3. Fast Concurrent Pushes (`scripts/agent-push.mjs`)

Inside any worktree, finish a batch by running:

```bash
npm run agent:push -- --agent <core|server|web|ops> --msg "feat(<role>): <summary>" --scoped
```

`scripts/agent-push.mjs` acquires `<gitCommonDir>/aegis-git.lock`, verifies secrets + checks in that isolated worktree, commits strictly owned paths, rebases onto `main`, fast-forwards the main worktree, and pushes straight to `origin/main`.
