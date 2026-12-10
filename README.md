# AEGIS SWARM

**Autonomous Emergency Response & Supply Chain Logistics Swarm** for Hyderabad flood response (PromptWars × NIAT_KKH).

## Architecture Overview

Four specialized AI agents coordinate over an event-sourced mission control platform powered by **Cloudflare Workers AI (`clef-flash` / `clef`)** for calibrated probabilistic decisions (`score`, `choice`, `noul`), **Google Gemini** (`gemini-decision-1` fallback + `gemini-4-hydrogen` situation briefs), **Google Cloud Run**, **Google Maps / Routes API** (with Leaflet + OpenStreetMap fallback), **Firebase Firestore**, and **Open-Meteo** live rainfall + GloFAS river discharge.

- **`/demo`** — Deterministic scripted Hyderabad monsoon (`cloudburst`) scenario
- **`/live`** — Live Hyderabad weather & GloFAS river telemetry (with simulated fleet & depot stock)

> **Honest Scope:** Weather and river discharge in `/live`, maps, routes, and AI decisions are real. Fleet GPS, depot stock, relief requests, and the `/demo` storm are simulated; flood zones are illustrative.

## Workspace Layout

- `packages/core` (`@aegis/core`) — Pure TypeScript domain schemas, geo math, inventory ledger, vehicle motion, hazard rules, scenarios, and agent logic (zero IO)
- `apps/server` (`@aegis/server`) — Hono API, SSE stream, Open-Meteo/Clef/Gemini/Routing providers, SessionManager, Firestore persistence
- `apps/web` (`@aegis/web`) — React + Vite + Zustand mission control UI
- `data/` — Seed zones, depots, camps, fleet, weather cells, baked routes, and recorded Clef fixtures (< 300 KB each)
- `scripts/` — Probes, route baking, Clef evaluation/recording, repo hygiene, and parallel subagent git push helper
- `docs/plan/` — Project Bible, Clef Decision Spec, 50-phase execution plan, and submission playbook

## Quick Start

```bash
cp .env.example .env
npm install
npm run typecheck && npm run lint && npm test
npm run dev
```

## Multi-Agent Parallel Development & Fast Git Push

Subagents follow strict directory ownership on `main` (single-branch rule) and commit/push safely via the mutex-locked helper:

```bash
npm run agent:push -- --agent core --msg "feat(core): implement geo library" --scoped
npm run agent:push -- --agent server --msg "feat(server): add open-meteo provider" --scoped
npm run agent:push -- --agent web --msg "feat(web): build mission control shell" --scoped
```

See [docs/MULTI_AGENT_WORKFLOW.md](docs/MULTI_AGENT_WORKFLOW.md) for orchestration details.
