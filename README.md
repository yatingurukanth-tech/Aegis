# AEGIS SWARM

**Autonomous Emergency Response & Supply Chain Logistics Swarm** for Hyderabad disaster relief (`PromptWars × NIAT_KKH`).

During floods, natural disasters, damaged infrastructure, and major supply disruptions, AEGIS SWARM autonomously coordinates end-to-end relief logistics across Hyderabad:
- **Continuous Monitoring:** Polls live weather and GloFAS river discharge (`Open-Meteo`) alongside continuous vehicle GPS telemetry and corridor hazard states.
- **Regional Supplier Discovery & Split Allocation:** Queries real-time availability across regional suppliers and relief depots, automatically splitting purchase orders when a primary supplier suffers a disruption or stock shortage.
- **Safe-Route Navigation Around Affected Areas:** Evaluates active delivery polylines against flood and damaged-infrastructure polygons in real time, computing bypass detours via Google Routes API / OSRM when corridors are compromised.
- **Collaborative Multi-Agent Swarm:** Four specialized AI agents coordinate relief orders and deliveries over a typed event bus (`agent.handoff`), governed by a 4-tier Cloudflare Clef + Gemini decision ladder and a fail-safe **Human Override Queue**.

## Problem Statement Alignment Matrix

| Challenge Requirement | Implementation in AEGIS SWARM | Primary Modules |
| :--- | :--- | :--- |
| **Continuous monitoring of weather conditions & vehicle locations** | Scheduled Open-Meteo weather/river polling (`/live`) + deterministic storm progression (`/demo`) paired with continuous tick-based fleet GPS telemetry (`weather.updated`, `tick`). | `packages/core` (weather rules, vehicle motion), `apps/server` (Open-Meteo provider, `SessionManager`) |
| **Identify available supplies from regional suppliers** | Multi-supplier & depot inventory ledger tracking available essential supplies (medical kits, potable water, food rations, power units) with feasibility filtering and cross-supplier split-order optimization. | `packages/core` (`Supply & Inventory Broker`, inventory ledger), `data/` (supplier & depot seeds) |
| **Determine safe delivery routes around affected areas** | Deterministic polyline-vs-hazard polygon intersection (`Polyline ∩ inflated-hazard`), bypass waypoint search, and alternative route computation around flooded roads and damaged infrastructure. | `packages/core` (`Safe-Route Navigator`, geo math), `apps/server` (Google Routes API / OSRM provider) |
| **Autonomously coordinate relief orders & deliveries** | End-to-end relief order lifecycle (`pending` → `planned` / `held` → `dispatched` → `delivered`) with vehicle assignment, live in-transit rerouting, and event logging. | `packages/core` (`Dispatch Commander`), `apps/server` (`SessionManager`, `MemoryStore` / `PERSISTENCE=firestore` hook) |
| **Collaborative network of specialized AI agents** | Typed cross-agent event handoffs (`agent.handoff`) logged to the Mission Control Handoff Ledger, backed by Clef (`clef-flash` → `clef`) + `gemini-4-hydrogen` and human escalation for `< 0.70` confidence. | `packages/core` (4-agent swarm), `apps/server` (Decision Engine `decide()`), `apps/web` (Mission Control) |

---

## Live Modes & Deep Links

Both modes are served from a single container deployment (no login wall). Root `/` redirects to `/demo`.

- **Live Deployment:** `https://aegis-cuyy.onrender.com/demo` · `https://aegis-cuyy.onrender.com/live`
- **[Demo Mode (`/demo`)](/demo)** — Deterministic seeded `cloudburst` scenario (60 sim-minutes ≈ 3 real minutes at `1×`; supports `1×`, `2×`, and `4×` clock speeds). Includes interactive rain slider, manual hazard injection/clearing, pause/reset, and a scripted borderline underpass event that triggers the Human Override Queue.
- **[Live Telemetry Mode (`/live`)](/live)** — Real-time Hyderabad weather and GloFAS river discharge from Open-Meteo (server-cached, `1×` real-time clock). Runs in readiness drill mode: hazards activate only if real thresholds are exceeded, and operators can submit relief requests and resolve overrides against simulated fleet and depot stock.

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
  subgraph CloudRun[Cloud Run: aegis-swarm]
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
    RT --> OS[(OSRM / baseline)]
    S --> WX[Open-Meteo Cache] --> OM[(Open-Meteo API)]
    SM --> FS[(Cloud Firestore)]
  end
  UI --> MAP[Google Maps JS / Leaflet Fallback]
```

---

## 4-Agent Swarm & Clef Decision Ladder

### Specialized Agents (Deterministic vs. Probabilistic Split)

Deterministic math never crosses into LLM prompts, and Clef never mutates world state directly—agents validate every returned choice against hard feasibility constraints before applying state transitions:

| Agent                         | Deterministic Logic (Code in `packages/core`)                                            | Probabilistic Judgment (Clef `score` / `choice` / `noul`)                            | Emitted Events                                                           |
| ----------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------ |
| **Weather & Hazard Sentinel** | Rule baseline levels, hysteresis (2 consecutive evaluations to clear), polygon inflation | Per-zone `danger` (`score` 0–4), `closure` (`noul`), global `storm_phase` (`choice`) | `weather.updated`, `hazard.activated`, `hazard.cleared`                  |
| **Supply & Inventory Broker** | Depot stock ledger, feasible candidate plan generation, hard constraint filtering        | `plan_choice` (`choice`), `urgency` (`score`) + `gemini-4-hydrogen` PO rationale     | `order.planned`                                                          |
| **Safe-Route Navigator**      | Polyline ∩ inflated-hazard geometry, bypass waypoint search, hold logic                  | `detour_choice` (`choice`), `detour_stays_safe` (`noul`)                             | `route.blocked`, `route.replanned`, `vehicle.held`                       |
| **Dispatch Commander**        | Vehicle assignment cost, KPI rollup, Override Queue management                           | `release` (`choice`), `priority` (`score`), `needs_human` (`noul`)                   | `vehicle.assigned`, `dispatch.released`, `override.*`, `brief.generated` |

Cross-agent handoffs emit `agent.handoff` events to the **Handoff Ledger** in Mission Control.

### Clef 4-Tier Decision Ladder & Fail-Safe Policy

Every agent judgment routes through `decide()` in the Decision Engine with state normalization, SHA-256 caching, and budget governance (`CLEF_DAILY_NEURON_CAP=8000`, `SESSION_DECISION_CAP=400`):

1. **Tier 1 — `clef-flash` (`@cf/cloudflare/clef-flash`)**: Handles all routine `score`, `choice`, and `noul` questions (2.5 s timeout).
2. **Tier 2 — `clef` (`@cf/cloudflare/clef`)**: Escalates any question with `confidence < 0.70` (or `|score - rulesLevel| ≥ 2` disagreement), and handles `highStakes: true` calls directly—such as releasing a convoy into a corridor with danger ≥ 2 (4 s timeout).
3. **Tier 3 — `gemini-decision-1`**: Automatic fallback if Cloudflare Workers AI errors, times out, or hits daily neuron caps (3 s timeout).
4. **Tier 4 — `rules` (Deterministic Fallback)**: Pure TypeScript rule baseline if all AI providers are unavailable.

**Fail-Safe Human Override Queue:** If confidence remains `< 0.70` after `clef` escalation, the engine immediately creates an `OverrideItem` in the Human Override Queue and applies its `safeDefault` (**hold / close**) until an operator clicks **Approve**, **Reject**, or **Hold**.

---

## Google Services Used

- **Google Cloud Run** — Single-container deployment (`asia-south1`, Hono API + SSE + static Vite SPA).
- **Google Maps JS API** — Interactive mission control map (with automatic Leaflet/OSM fallback).
- **Google Routes API (`computeRoutes`)** — Alternative route computation (`computeAlternativeRoutes`) protected by baked routes, 6 h cache, and `ROUTES_DAILY_CAP=40`.
- **Google Gemini (`gemini-decision-1` & `gemini-4-hydrogen`)** — Tier 3 structured decision fallback (`gemini-decision-1`) and JSON-schema situation briefs / PO rationales (`gemini-4-hydrogen`, also callable on demand via `GET /api/sessions/:id/brief`).
- **Persistence (`memory` / `firestore` config hook)** — Bounded in-memory session, ring-buffer, and budget governor state (`MemoryStore` default; `PERSISTENCE=firestore` config hook ready for Cloud Run).
- **Secret Manager** — Runtime injection of `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `GEMINI_API_KEY`, and `MAPS_API_KEY`.
- **Cloud Logging** — Structured JSON logs on stdout (`severity`, `requestId`).

---

## Honest Scope Disclaimer

- **Real:** Live Hyderabad weather forecasts and GloFAS river discharge in `/live` (via Open-Meteo), Google Maps JS / Leaflet map rendering, Google Routes API / OSRM routing, and live Cloudflare Clef + Google Gemini AI decisions.
- **Simulated:** Vehicle fleet GPS telemetry, depot warehouse stock levels, relief camp requests, and the `/demo` `cloudburst` storm script.
- **Illustrative Hazards:** Flood zones and inflated hazard polygons are **illustrative** scenario boundaries for logistics demonstration, not official municipal or hydrological flood maps.

### Attribution

[Weather data by Open-Meteo.com](https://open-meteo.com/) (licensed under [CC-BY 4.0](https://creativecommons.org/licenses/by/4.0/)).

---

## Local Development & Verification

### Quick Start

```bash
cp .env.example .env
npm install
npm run typecheck && npm run lint && npm test
npm run dev
```

- **Quota Protection:** `.env.example` defaults to `MAP_PROVIDER=leaflet` and `PERSISTENCE=memory` so local development consumes zero Google Maps/Routes or Firestore quota.
- **Hygiene & Submission Checks:**

```bash
npm run check:size && npm run check:secrets
```

See [docs/ADR.md](docs/ADR.md) for Architecture Decision Records.

---

## Workspace Layout

- `packages/core` (`@aegis/core`) — Pure TypeScript domain schemas, geo math, inventory ledger, vehicle motion, hazard rules, scenarios, and agent logic (zero IO)
- `apps/server` (`@aegis/server`) — Hono API, SSE stream, Open-Meteo/Clef/Gemini/Routing providers, and `SessionManager`
- `apps/web` (`@aegis/web`) — React + Vite + Zustand mission control UI
- `data/` — Seed zones, depots, camps, fleet, weather cells, baked routes, and recorded Clef fixtures (`< 300 KB` each)
- `scripts/` — Probes, route baking, Clef evaluation/recording, repo hygiene, and parallel subagent git push helper
- `docs/` — Architecture Decision Records (`ADR.md`) and planning/specification docs (`docs/plan/`)
