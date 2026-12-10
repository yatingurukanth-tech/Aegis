# AGENTS.md — AEGIS SWARM Engineering & Orchestration Rules

Read `docs/plan/00_START_HERE.md`, `docs/plan/01_PROJECT_BIBLE.md`, `docs/plan/02_CLEF_DECISION_SPEC.md`, `docs/plan/03_PHASES_01-25.md`, and `docs/plan/04_PHASES_26-50.md` before making changes.

## 1. Non-Negotiable Repository Rules (PromptWars Compliance)

- **Single Branch Only:** Work strictly on `main`. NEVER create or push feature branches to `origin`.
- **Repo Size < 10 MB:** Never commit `node_modules`, `dist`, build artifacts, binaries, or datasets > 300 KB.
- **Zero Secrets in Git:** Never commit `.env`, API keys, or service account JSONs. Use environment variables + Secret Manager.
- **Cloud Run Target:** App must build via root `Dockerfile` and listen on `process.env.PORT || 8080`.

## 2. Parallel Sub-Agent Directory Ownership

After Phase 5, parallel sub-agents MUST respect strict directory boundaries to avoid merge conflicts:

- **CORE Agent:** Owns `packages/core/**` and `data/**`. Pure TypeScript only — **zero network/filesystem IO**.
- **SERVER Agent:** Owns `apps/server/**` and `scripts/**`.
- **WEB Agent:** Owns `apps/web/**`.
- **OPS / Coordinator:** Owns root config files (`package.json`, `Dockerfile`, `.github/**`, `README.md`, `docs/**`).

## 3. Core Architecture Invariants

- **Clef is the Decision Engine:** Every agent's judgment (`danger`, `closure`, `plan_choice`, `detour_choice`, `release`, `needs_human`) routes through `decide()` in the Decision Engine (`clef-flash` → `clef` escalation → `gemini-decision-1` → `rules` fallback).
- **Deterministic Logic Stays in Code:** Stock math, polygon intersection, ETA, vehicle motion, budget caps, and hysteresis rules are pure deterministic TypeScript in `packages/core`. Clef never mutates state directly.
- **Fail-Safe Default:** Any decision with `confidence < 0.70` after `clef` escalation MUST create an `OverrideItem` and immediately apply its `safeDefault` (hold/close).
- **Dual Modes, One Deployment:** `/demo` (scripted Hyderabad `cloudburst` storm) and `/live` (real Open-Meteo Hyderabad weather + GloFAS river discharge) are served from the same Cloud Run container. No login wall.
- **Maps Quota Protection:** Develop with `MAP_PROVIDER=leaflet`. Always check `data/baked-routes.json` and the 6h route cache before calling Google Routes API (`ROUTES_DAILY_CAP=40`).

## 4. Quality & Verification Gate (Run Before Every Commit)

```bash
npm run typecheck && npm run lint && npm test
```

- Strict TypeScript (`strict: true`, `noUncheckedIndexedAccess: true`). No `any`.
- Validate all external API inputs and REST payloads with `zod`.
- Maintain WCAG AA accessibility (semantic landmarks, keyboard operability, `aria-live="polite"` on logs, icon + text status badges).
- Never use `console.log` in server code; use the structured JSON logger (`severity`, `requestId`).
