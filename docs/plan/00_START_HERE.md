# AEGIS SWARM — START HERE

Autonomous Emergency Response & Supply Chain Logistics Swarm · Hyderabad · PromptWars × NIAT_KKH

## Plan Files (`docs/plan/`, plus root `AGENTS.md`)

| File                        | Purpose                                                                                                   |
| --------------------------- | --------------------------------------------------------------------------------------------------------- |
| `00_START_HERE.md`          | Verdicts, fast-finish rules, cut list                                                                     |
| `01_PROJECT_BIBLE.md`       | Architecture, domain schemas, API, UX, security                                                           |
| `02_CLEF_DECISION_SPEC.md`  | Clef models, questions, escalation ladder, budget                                                         |
| `03_PHASES_01-25.md`        | **Ultra-Fast Phases F1–F3** (Foundation closeout, CORE domain+4 agents, SERVER providers+Decision Engine) |
| `04_PHASES_26-50.md`        | **Ultra-Fast Phases F4–F6** (Server SSE host+integration, WEB live wiring+gate, Cloud Run deploy+submit)  |
| `05_SUBMISSION_PLAYBOOK.md` | Submission links, LinkedIn template, Attempt 1/2 rule                                                     |

## Core Architecture Verdicts (Do Not Deviate)

1. **One Container on Cloud Run:** React (Vite) + Hono (Node 22) serving `/demo` (scripted `cloudburst`) and `/live` (real Open-Meteo + GloFAS, simulated fleet/stock). No login wall (Commander/Observer toggle only).
2. **Clef Ladder:** `clef-flash` default -> `clef` for `<0.70` confidence escalation, rules disagreement `>=2`, or `highStakes` -> `rules` fallback (plus optional `gemini-decision-1`). `gemini-4-hydrogen` (or template fallback) for briefs/rationale.
3. **Deterministic Code First:** Stock math, polyline intersection, ETA, vehicle motion, and rules thresholds stay pure TS in `packages/core`.
4. **Quota Protection:** `MAP_PROVIDER=leaflet` during dev, pre-baked `data/baked-routes.json`, 6h route cache (`ROUTES_DAILY_CAP=40`), 10m/60m Open-Meteo server cache, `clef-recorded` / LRU cache.
5. **Repo Rules:** Single branch `main` only (`--detach` worktrees allowed locally), `<10 MB` repo, 0 secrets in git.

## Credit & Time Saver Rules (<1 Hour Finish)

- **6 Phases total (`F1–F6`), not 50.**
- **Max 2 subagents per phase** (avoid spawning 4–6 subagents for small files; consolidate cleanly).
- **Cut permanently to save time/credits:** `archive-replay`, `P41` separate perf pass, heavyweight `eval-clef` sweep (`sentinel-golden.json` already exists), and make `gemini-decision-1` + `Firestore` optional (only add if fast; `clef-flash -> clef -> rules` and `MemoryStore` pass cleanly).
