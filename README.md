# AEGIS SWARM

**Autonomous Emergency Response & Supply Chain Logistics Swarm**  
**Domain:** Emergency Management | Supply Chain Logistics | Resource Optimisation | Multi-Agent Collaboration · `PromptWars × NIAT_KKH`

During emergencies such as floods, natural disasters, damaged infrastructure, and major supply disruptions, coordinating essential relief deliveries breaks down when supply availability, road safety, and vehicle locations shift faster than manual dispatchers can track. **AEGIS SWARM** solves this with a collaborative network of four specialized AI agents that continuously monitor weather and vehicle telemetry, discover available stock across regional suppliers, compute safe bypass routes around compromised corridors, and autonomously coordinate relief orders and deliveries—escalating uncertain calls to a fail-safe **Human Override Queue**.

---

## Problem Statement Alignment Matrix

| Challenge Requirement                                               | Implementation in AEGIS SWARM                                                                                                                                                                                                                                                              | Primary Modules                                                                                                                                                                                                                    |
| :------------------------------------------------------------------ | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Continuous monitoring of weather conditions & vehicle locations** | Polls real-time Hyderabad precipitation & GloFAS river discharge (`Open-Meteo`, 10m/60m SWR cache) in `/live` or seeded storm progression in `/demo`, paired with continuous 250 ms SSE vehicle GPS & corridor-state telemetry.                                                            | [hazardRules.ts](packages/core/src/rules/hazardRules.ts), [vehicleMotion.ts](packages/core/src/motion/vehicleMotion.ts), [openmeteo.ts](apps/server/src/providers/openmeteo.ts), [manager.ts](apps/server/src/sessions/manager.ts) |
| **Identify available supplies from regional suppliers**             | Queries real-time regional depot stock (`water_l`, `food_kits`, `med_kits`, `generators`), reserves inventory atomically, and generates split-order fulfillment plans across secondary suppliers when a primary hub faces shortages or flood exposure.                                     | [ledger.ts](packages/core/src/inventory/ledger.ts), [broker.ts](packages/core/src/agents/broker.ts), [seed.ts](packages/core/src/data/seed.ts)                                                                                     |
| **Determine safe delivery routes around affected areas**            | Evaluates candidate delivery polylines against inflated hazard polygons (`+200 m` / `+400 m`), searches perpendicular bypass waypoints, and queries `Google Routes API` / `OSRM` / baked routes to keep convoys at zero hazard exposure.                                                   | [polygon.ts](packages/core/src/geo/polygon.ts), [navigator.ts](packages/core/src/agents/navigator.ts), [router.ts](apps/server/src/routing/router.ts)                                                                              |
| **Autonomously coordinate relief orders & deliveries**              | Executes the full relief lifecycle (`pending` → `planned` / `held` → `dispatched` → `delivered`) with vehicle assignment, live in-transit rerouting, and situation/PO briefs (`gemini-4-hydrogen`).                                                                                        | [commander.ts](packages/core/src/agents/commander.ts), [worldState.ts](packages/core/src/world/worldState.ts), [hydrogen.ts](apps/server/src/providers/hydrogen.ts)                                                                |
| **Collaborative network of specialized AI agents**                  | Four autonomous agents (`Sentinel`, `Broker`, `Navigator`, `Commander`) collaborate via typed `agent.handoff` events on `MessageBus`, routed through a calibrated 4-tier decision ladder (`clef-flash` → `clef` → `gemini-decision-1` → `rules`) with `< 0.70` confidence fail-safe holds. | [messageBus.ts](packages/core/src/bus/messageBus.ts), [engine.ts](apps/server/src/decision/engine.ts), [SwarmPanel.tsx](apps/web/src/components/SwarmPanel.tsx)                                                                    |

---

## End-to-End Autonomous Relief Flow

1. **Continuous Monitoring (`Weather & Hazard Sentinel`):** Evaluates rainfall rates (`mm/h`), 24-hour accumulation, and Musi river discharge ratios across 12 Hyderabad flood corridors using deterministic rules + Cloudflare Clef (`danger` score 0–4, `closure` noul, `storm_phase` choice) with 2-step hysteresis to avoid route flapping.
2. **Regional Supplier Discovery & Resource Optimisation (`Supply & Inventory Broker`):** Computes feasible single-depot and split-depot fulfillment candidates (`planFulfillment`), filters against active hazard exposure, picks the optimal plan via Clef (`plan_choice` + `urgency`), reserves stock, and generates a plain-text purchase-order rationale via `gemini-4-hydrogen`.
3. **Safe-Route Navigation (`Safe-Route Navigator`):** Continuously checks active convoy polylines against inflated hazard polygons (`Polyline ∩ Hazard`). On intersection, triggers `route.blocked`, computes safe detours via `Google Routes API` / `OSRM` / perpendicular bypass waypoints, validates `detour_stays_safe` via Clef, or holds the convoy cleanly until corridors clear.
4. **Autonomous Dispatch & Fail-Safe Escalation (`Dispatch Commander`):** Assigns vehicles, escalates high-stakes corridor entries (`danger >= 2`) directly to the 27B `clef` model, and immediately places any `< 0.70` confidence decision into the **Human Override Queue** with its `safeDefault` (`hold` / `close`) applied until an operator approves, rejects, or holds.

---

## Live Modes & Deep Links

Both modes run from a single container deployment without a login wall (root `/` redirects to `/demo`):

- **Live Deployment:** `https://aegis-cuyy.onrender.com/demo` · `https://aegis-cuyy.onrender.com/live`
- **[Demo Mode (`/demo`)](/demo):** Deterministic seeded `cloudburst` storm (60 sim-min at `1×`, `2×`, `4×` speed). Demonstrates Musi corridor activation/rerouting, Central depot water shortfall split orders, and a borderline Begumpet underpass override. Includes rain slider and manual hazard injection/clear controls.
- **[Live Telemetry Mode (`/live`)](/live):** Real-time Hyderabad weather and GloFAS river discharge via Open-Meteo (`1×` real-time clock). Activates hazards only when live thresholds are exceeded and supports submitting real relief requests and resolving overrides against simulated fleet and depot stock.

| Capability           | `/demo`                                               | `/live`                                                                         |
| -------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------- |
| **Weather & River**  | Scripted `cloudburst` storm (seeded, deterministic)   | Real Open-Meteo forecast (10 min cache) + GloFAS river discharge (60 min cache) |
| **Simulation Clock** | `1 real s = 20 sim s` (`1×`, `2×`, `4×`)              | Real-time (`1×`)                                                                |
| **Hazards**          | Scenario script + manual injection/clear              | Activated only when real thresholds are exceeded                                |
| **Fleet & Stock**    | Simulated                                             | Simulated (labelled in UI)                                                      |
| **Operator Actions** | Rain slider, inject/clear hazard, pause, speed, reset | Create relief request, resolve overrides                                        |

---

## Architecture

```mermaid
flowchart LR
  UI[React Mission Control] -->|REST + SSE| API
  subgraph CloudRun[Container: aegis-swarm]
    API[Hono API + SSE] --> SM[SessionManager]
    SM --> BUS[MessageBus]
    BUS --- S[Sentinel] & B[Broker] & N[Navigator] & C[Commander]
    S & B & N & C --> DE[Decision Engine]
    DE --> CF[(clef-flash / clef)]
    DE --> GD[(gemini-decision-1)]
    DE --> RU[rules fallback]
    B & C --> HY[(gemini-4-hydrogen)]
    N --> RT[Routing Service]
    RT --> BK[(baked routes JSON)]
    RT --> GR[(Google Routes API)]
    RT --> OS[(OSRM / fallback)]
    S --> WX[Open-Meteo Cache] --> OM[(Open-Meteo API)]
    SM --> ST[(Memory / Firestore Hook)]
  end
  UI --> MAP[Google Maps JS / Tactical Vector Map]
```

### Deterministic Core vs. Probabilistic AI Judgment

- **Deterministic Code (`packages/core`, zero IO):** Stock reservation math, polyline-polygon intersection, polygon inflation (`+200 m` / `+400 m`), ETA/distance, vehicle motion (`30 km/h`), hysteresis, and budget caps.
- **Probabilistic AI (`apps/server/src/decision`):** Severity scoring, corridor closure judgment, fulfillment plan preference, detour selection, and convoy release gating. Agents validate every AI choice against hard feasibility constraints before mutating state.
- **4-Tier Decision Ladder:** `clef-flash` (routine, 2.5 s) → `clef` (low-confidence `< 0.70`, rules disagreement `≥ 2`, or `highStakes`, 4 s) → `gemini-decision-1` (provider failover, 3 s) → `rules` (zero-dependency deterministic fallback).

---

## Google Services & External Integrations

- **Google Cloud Run** — Single-container deployment (`asia-south1`, Hono API + SSE + static Vite SPA).
- **Google Maps JS API & Routes API (`computeRoutes`)** — Interactive map + alternative route calculation protected by baked Hyderabad routes, 6 h cache, and `ROUTES_DAILY_CAP=40`.
- **Google Gemini (`gemini-decision-1` & `gemini-4-hydrogen`)** — Tier 3 decision failover and JSON-schema situation briefs / PO rationales (`GET /api/sessions/:id/brief`).
- **Cloudflare Workers AI (`clef-flash` & `clef`)** — Primary calibrated decision engine with SHA-256 state caching and `BudgetGovernor` (`CLEF_DAILY_NEURON_CAP=8000`).
- **Open-Meteo & GloFAS** — Live weather forecast and river discharge telemetry in `/live`.
- **Cloud Logging & Secret Manager** — Structured stdout JSON logging (`severity`, `requestId`) and runtime secret injection.

---

## Quality, Security & Accessibility Controls

- **Type Safety & Architecture:** Strict TypeScript (`strict: true`, `noUncheckedIndexedAccess: true`, zero `any`), Zod validation on all REST/provider/env boundaries, and pure zero-IO domain logic in `packages/core`.
- **Security:** Strict CSP (`object-src 'none'`, `frame-ancestors 'none'`, no `unsafe-inline` scripts), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Permissions-Policy`, `64 KB` body limit, per-IP rate limiting (`30 req/min`), path-traversal protection, and plain-text sanitization for field notes and LLM outputs.
- **Accessibility (WCAG 2.2 AA):** Semantic landmarks, skip link, keyboard-operable map entities and `tablist`/`tabpanel` widgets, `aria-live="polite"` event log, `role="progressbar"` confidence meters, `prefers-reduced-motion` support, and icon + text status badges (documented in [docs/a11y-report.md](docs/a11y-report.md)).

---

## Honest Scope Disclaimer

- **Real:** Live Hyderabad weather forecasts and GloFAS river discharge in `/live` (via Open-Meteo), Google Maps JS / tactical vector map rendering, Google Routes API / OSRM routing, and live Cloudflare Clef + Google Gemini AI decisions.
- **Simulated:** Vehicle fleet GPS telemetry, depot warehouse stock levels, relief camp requests, and the `/demo` `cloudburst` storm script.
- **Illustrative Hazards:** Flood zones and inflated hazard polygons are **illustrative** scenario boundaries for logistics demonstration, not official municipal or hydrological flood maps.

### Attribution

[Weather data by Open-Meteo.com](https://open-meteo.com/) (licensed under [CC-BY 4.0](https://creativecommons.org/licenses/by/4.0/)).

---

## Local Development & Verification

```bash
cp .env.example .env
npm install
npm run format:check && npm run typecheck && npm run lint && npm test
npm run build && npm run check:size && npm run check:secrets
npm run dev
```

- **Quota Protection:** `.env.example` defaults to `MAP_PROVIDER=leaflet` and `PERSISTENCE=memory` so local development consumes zero Google Maps/Routes or Firestore quota.
- **Docs:** [Architecture Decision Records](docs/ADR.md) · [API Facts & Probes](docs/API_FACTS.md) · [Deployment Guide](docs/DEPLOY.md) · [Accessibility Audit](docs/a11y-report.md)
