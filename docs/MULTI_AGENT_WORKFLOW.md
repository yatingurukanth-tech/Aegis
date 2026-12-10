# Multi-Agent Parallel Execution & Fast Git Push Guide

This workspace is configured so **3 parallel subagents (`CORE`, `SERVER`, `WEB`)** plus an **Orchestrator (`OPS`)** can build phases concurrently and commit + push rapidly to `origin/main` with **zero branch sprawl** and **zero `.git/index.lock` collisions**.

## 1. Directory Ownership Map (`AGENTS.md` §2)

| Role     | Owned Paths                                                                    | Phase Track                       |
| -------- | ------------------------------------------------------------------------------ | --------------------------------- |
| `core`   | `packages/core/**`, `data/**`                                                  | P4 (serial), then P6–12 → P21–25  |
| `server` | `apps/server/**`, `scripts/**`                                                 | P3 (serial), then P13–20 → P26–28 |
| `web`    | `apps/web/**`                                                                  | P29–38 (against P4 mock SSE)      |
| `ops`    | Root configs, `Dockerfile`, `.github/**`, `docs/**`, `.agents/**`, `README.md` | P1–2, P5, P43–50                  |

## 2. How Fast Concurrent Pushes Work (`scripts/agent-push.mjs`)

Every subagent finishes its phase by running:

```bash
npm run agent:push -- --agent <role> --msg "feat(<role>): P<num> <summary>" --scoped
```

Under the hood, `scripts/agent-push.mjs`:

1. Acquires an exclusive lock at `.git/aegis-git.lock` (retries every 120 ms up to 90 s, auto-recovers stale locks > 120 s).
2. Enforces `HEAD` === `main` (single-branch rule).
3. Scans owned paths for accidental secrets (`check-secrets.mjs`) and oversized files.
4. Runs workspace-scoped `typecheck`, `lint`, and `vitest` (`--scoped` prevents half-written sibling agent files from blocking your commit; omit `--scoped` at join points).
5. Stages **strictly** the agent's owned directories (`git add -A -- <ownedPaths>`).
6. Commits `[<agent>] <msg>` and immediately pushes to `origin/main`.
7. Releases `.git/aegis-git.lock`.

## 3. Ready-to-Paste Prompts for Parallel Chats (after P4/P5)

Open 3 separate Antigravity chats on `c:\Users\hyder\Desktop\hackathon` and paste one role prompt per chat:

- **Chat 1 — CORE Agent (`packages/core/**`, `data/**`):**

  > You are the **CORE Agent** for AEGIS SWARM. Read `AGENTS.md`, `docs/plan/01_PROJECT_BIBLE.md`, `docs/plan/02_CLEF_DECISION_SPEC.md`, `docs/plan/03_PHASES_01-25.md`, and `.agents/rules/multi-agent-git.md`. Edit ONLY `packages/core/**` and `data/**` (pure TypeScript, zero network/FS IO). Execute Phases P6–P12, then P21–P25 in order. After each phase passes tests, commit and push to `origin/main` using: `npm run agent:push -- --agent core --msg "feat(core): P<n> <summary>" --scoped`.

- **Chat 2 — SERVER Agent (`apps/server/**`, `scripts/**`):**

  > You are the **SERVER Agent** for AEGIS SWARM. Read `AGENTS.md`, `docs/plan/01_PROJECT_BIBLE.md`, `docs/plan/02_CLEF_DECISION_SPEC.md`, `docs/plan/03_PHASES_01-25.md`, `docs/plan/04_PHASES_26-50.md`, and `.agents/rules/multi-agent-git.md`. Edit ONLY `apps/server/**` and `scripts/**`. Execute Phases P13–P20, then join with CORE for P26–P28. After each phase passes tests, commit and push to `origin/main` using: `npm run agent:push -- --agent server --msg "feat(server): P<n> <summary>" --scoped`.

- **Chat 3 — WEB Agent (`apps/web/**`):**
  > You are the **WEB Agent** for AEGIS SWARM. Read `AGENTS.md`, `docs/plan/01_PROJECT_BIBLE.md`, `docs/plan/04_PHASES_26-50.md`, and `.agents/rules/multi-agent-git.md`. Edit ONLY `apps/web/**`. Execute Phases P29–P37 against the P4 mock SSE fixture, then join with SERVER for P38. After each phase passes tests, commit and push to `origin/main` using: `npm run agent:push -- --agent web --msg "feat(web): P<n> <summary>" --scoped`.
