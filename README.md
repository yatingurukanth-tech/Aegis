# AEGIS SWARM

**Autonomous Emergency Response & Supply Chain Logistics Swarm**  
**Chosen Vertical:** Emergency Management · Supply Chain Logistics · Resource Optimisation · Multi-Agent Collaboration

During floods, natural disasters, and infrastructure disruptions, emergency relief coordination breaks down when hazard levels, road safety, warehouse stock, and convoy locations shift faster than manual dispatchers can track. **AEGIS SWARM** is a real-time, multi-agent emergency logistics platform for Hyderabad that monitors live weather and river telemetry, discovers available regional supplies, computes hazard-free detour routes, and autonomously dispatches relief convoys—escalating uncertain calls to a fail-safe **Human Override Queue**.

- **Live Demo Mode:** [https://aegis-cuyy.onrender.com/demo](https://aegis-cuyy.onrender.com/demo) _(deterministic 60-min Hyderabad cloudburst simulation)_
- **Live Telemetry Mode:** [https://aegis-cuyy.onrender.com/live](https://aegis-cuyy.onrender.com/live) _(live Open-Meteo weather & GloFAS river discharge)_

---

## Problem Statement Alignment

| Challenge Requirement                                               | Approach & Implementation in AEGIS SWARM                                                                                                                                                                                                                                                 | Primary Modules & Verification                                                                                                                                                                                                                            |
| :------------------------------------------------------------------ | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Continuous monitoring of weather conditions & vehicle locations** | Polls live Hyderabad precipitation (`Open-Meteo`, 10m SWR cache) and GloFAS river discharge (60m SWR cache) in `/live` or runs a seeded storm script in `/demo`, paired with 250 ms SSE vehicle GPS and corridor-state telemetry.                                                        | [openmeteo.ts](apps/server/src/providers/openmeteo.ts) · [sentinel.ts](packages/core/src/agents/sentinel.ts) · [vehicleMotion.ts](packages/core/src/motion/vehicleMotion.ts) · [manager.ts](apps/server/src/sessions/manager.ts)                          |
| **Identify available supplies from regional suppliers**             | Queries unreserved stock (`water_l`, `food_kits`, `med_kits`, `generators`) across 4 regional Hyderabad depots, reserves inventory atomically, and generates single- or split-depot fulfillment plans with explicit shortfall tracking.                                                  | [ledger.ts](packages/core/src/inventory/ledger.ts) · [broker.ts](packages/core/src/agents/broker.ts) · [engine.test.ts](packages/core/test/engine.test.ts)                                                                                                |
| **Determine safe delivery routes around affected areas**            | Tests candidate polylines against inflated active hazard polygons (`+200 m` / `+400 m`), generates perpendicular bypass waypoints, and resolves safe routes via `baked-routes.json` → `Google Routes API` → `OSRM` → deterministic bypass, holding convoys cleanly when `NO_SAFE_ROUTE`. | [polygon.ts](packages/core/src/geo/polygon.ts) · [navigator.ts](packages/core/src/agents/navigator.ts) · [router.ts](apps/server/src/routing/router.ts) · [routing.test.ts](apps/server/test/routing.test.ts)                                             |
| **Autonomously coordinate relief orders & deliveries**              | Executes the full relief lifecycle (`pending` → `planned` / `held` → `dispatched` → `delivered`), matches vehicles by cargo type/capacity/depot, supports in-transit rerouting, and generates structured Situation Briefs & PO rationales.                                               | [commander.ts](packages/core/src/agents/commander.ts) · [worldState.ts](packages/core/src/world/worldState.ts) · [hydrogen.ts](apps/server/src/providers/hydrogen.ts) · [cloudburst.integration.test.ts](apps/server/test/cloudburst.integration.test.ts) |
| **Collaborative network of specialized AI agents**                  | Four autonomous agents (`Sentinel`, `Broker`, `Navigator`, `Commander`) communicate via typed events and `agent.handoff` messages on `MessageBus`, routing judgments through a calibrated 4-tier decision ladder with `< 0.70` confidence fail-safe human overrides.                     | [messageBus.ts](packages/core/src/bus/messageBus.ts) · [engine.ts](apps/server/src/decision/engine.ts) · [SwarmPanel.tsx](apps/web/src/components/SwarmPanel.tsx) · [agents.test.ts](packages/core/test/agents.test.ts)                                   |

---

## Approach & Logic

AEGIS SWARM separates **deterministic domain invariants** from **calibrated probabilistic AI judgment**:

1. **Pure Deterministic Core (`packages/core`, zero IO):**
   - Inventory reservations (`reserveStock`, `commitStock`, `releaseStock`), polyline–polygon intersection, radial hazard inflation (`+200 m` L2–L3, `+400 m` L4), 2-step hysteresis (to prevent route flapping), vehicle kinematics (`30 km/h`), and pure event-sourced state reducers (`applyWorldAction`, `stepWorld`) execute deterministically with zero network, filesystem, or ambient-clock side effects.
2. **4-Tier Calibrated Decision Engine (`apps/server/src/decision/engine.ts`):**
   - Every agent judgment (`danger`, `closure`, `plan_choice`, `detour_choice`, `detour_stays_safe`, `release`, `needs_human`) routes through `decide()`:
     1. **Tier 1 (`clef-flash`)** — Fast routine evaluations (`2.5 s` timeout, SHA-256 state-hashed 30-min LRU cache).
     2. **Tier 2 (`clef`)** — Escalates automatically when `confidence < 0.70`, rules disagreement `≥ 2`, or `highStakes: true` (e.g., vehicle entering corridor danger `≥ 2`, `4 s` timeout).
     3. **Tier 3 (`gemini-decision-1`)** — Structured decision failover on Cloudflare error, timeout, or daily neuron cap (`CLEF_DAILY_NEURON_CAP=8000`).
     4. **Tier 4 (`rules`)** — Zero-dependency deterministic baseline fallback (never cached so upstream recovery takes effect immediately).
   - **Fail-Safe Default:** Any decision remaining `< 0.70` confidence after escalation immediately applies its `safeDefault` (`hold` / `close`) and creates a pending `OverrideItem` in the **Human Override Queue** until an operator approves, rejects, or holds it.
3. **Resilient Supply & Safe Routing:**
   - **Broker** evaluates up to 3 fulfillment plans (`byNearest`, `bySafest`, `byLargestStock`), atomically reserves stock across split depots, and re-evaluates held requests when corridors clear.
   - **Commander** selects idle (or post-delivery) vehicles matching cargo type (`tanker`, `truck`, `medvan`, `generator`) and capacity, escalating dangerous corridors.
   - **Navigator** monitors active routes against active hazards, reroutes onto safe bypass detours without re-triggering on already-enclosed exit segments, and respects pending human overrides before resuming held vehicles.

---

## How the Solution Works

```mermaid
flowchart LR
  UI[React Mission Control] -->|REST + SSE 250ms| API[Hono API Server]
  API --> SM[SessionManager + Lock + TTL]
  SM --> BUS[Typed MessageBus]
  BUS --- S[Sentinel] & B[Broker] & N[Navigator] & C[Commander]
  S & B & N & C --> DE[4-Tier Decision Engine]
  DE --> CF[(clef-flash / clef)]
  DE --> GD[(gemini-decision-1)]
  DE --> RU[Deterministic Rules]
  B & C --> HY[(gemini-4-hydrogen / Template Briefs)]
  N --> RT[Routing Service]
  RT --> BK[(baked-routes.json)]
  RT --> GR[(Google Routes API v2)]
  RT --> OS[(OSRM / Perpendicular Bypass)]
  S --> WX[Open-Meteo SWR Cache] --> OM[(Open-Meteo & GloFAS)]
  UI --> MAP[Tactical Vector Map / Google Maps JS]
```

### Live Modes (Single Container, No Login Wall)

Root `/` redirects to `/demo`. Both modes run from the same container (`node:22-slim`, `PORT || 8080`):

| Capability            | `/demo` (Scripted Cloudburst)                                                                           | `/live` (Real-Time Hydromet)                                              |
| :-------------------- | :------------------------------------------------------------------------------------------------------ | :------------------------------------------------------------------------ |
| **Weather & River**   | Deterministic 60 sim-min Hyderabad `cloudburst` storm                                                   | Live Open-Meteo forecast (10m cache) & GloFAS river discharge (60m cache) |
| **Clock**             | `1 real s = 20 sim s` (`1×`, `2×`, `4×`)                                                                | Real-time (`1×`)                                                          |
| **Hazards**           | Scenario threshold progression + manual injection/clear                                                 | Activated only when real Open-Meteo / GloFAS thresholds exceed limits     |
| **Fleet & Stock**     | Simulated (4 depots, 6 vehicles, 5 relief camps)                                                        | Simulated (clearly labelled in UI)                                        |
| **Operator Controls** | Play/pause, speed, reset, debounced rain slider, inject/clear hazard, create request, resolve overrides | Create relief request, readiness drill, generate brief, resolve overrides |

---

## Assumptions Made & Scope Boundaries

1. **Real vs. Simulated Telemetry:** In `/live`, weather forecasts and GloFAS river discharge are fetched live from Open-Meteo (with 6h stale-while-revalidate fallback on outage). Fleet GPS coordinates, warehouse stock, relief camps, and the `/demo` cloudburst curve are deterministic simulations for logistics demonstration—not an operational emergency dispatch system.
2. **Illustrative Hazard Polygons:** Corridor flood polygons and `+200 m` / `+400 m` safety buffers around Hyderabad intersections are illustrative logistics boundaries, not official municipal hydrological flood maps.
3. **Ephemeral In-Memory State:** Sessions, event ring buffers (`500` frames), and daily quota counters live in process memory (`PERSISTENCE=memory`). `PERSISTENCE=firestore` is reserved as an env configuration hook for future Cloud Firestore ADC wiring and does not persist across container restarts.
4. **Quota-Protected Maps & AI Providers:** Local development defaults to `MAP_PROVIDER=leaflet` (rendering the interactive SVG Tactical Vector Map) and `ROUTING_PROVIDER=auto` (checking `data/baked-routes.json` and a 6h LRU cache before `Google Routes v2` capped at `ROUTES_DAILY_CAP=40` or `OSRM`). When `MAP_PROVIDER=auto` and `MAPS_API_KEY` is configured, Google Maps JS renders live hazard polygons, routes, depots, camps, and fleet markers. When Clef/Gemini keys are absent or budgets cap out, the system degrades gracefully to deterministic `rules` and template briefs.
5. **Kinematics & Travel Time:** Convoys travel at a baseline `30 km/h` along route polylines, and `SessionManager` advances simulation ticks only while at least one SSE subscriber is connected (evicting idle sessions after `20 min`).

---

## Quality, Security, Efficiency & Accessibility

- **Code Quality:** Strict TypeScript (`strict: true`, `noUncheckedIndexedAccess: true`, zero `any`), pure zero-IO `packages/core`, and Zod validation at every external API, provider, and environment boundary.
- **Security:** Strict CSP (`object-src 'none'`, `frame-ancestors 'none'`, no `unsafe-inline` scripts), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, streaming `64 KB` body limit before heap buffering, validated `X-Request-Id`, `Cache-Control: no-store` on `/api/*`, per-IP rate limiting (`30 req/min`), path-traversal guards, and plain-text/bidi control sanitization (`sanitizeNote`).
- **Efficiency:** SSE tick gating (0-subscriber pause), paused-session tick suppression, per-session async lock, exponential SSE reconnect backoff, debounced slider commands, 10m/60m Open-Meteo SWR cache, 6h bounded LRU route cache, SHA-256 decision cache, and `BudgetGovernor` caps.
- **Accessibility (WCAG 2.2 AA):** Semantic landmarks, skip link, keyboard-operable map entities and `tablist`/`tabpanel` widgets, `OverrideDrawer` focus trap + focus restoration, `36px` mobile touch targets, `>= 4.5:1` contrast, `aria-live="polite"` status announcements, `role="progressbar"` confidence meters, and `prefers-reduced-motion` support. Details in [docs/a11y-report.md](docs/a11y-report.md).

---

## Local Development & Verification

Requires Node.js `22+` and npm `10+`.

```bash
cp .env.example .env
npm install
npm run format:check && npm run typecheck && npm run lint && npm test
npm run build && npm run check:size && npm run check:secrets
npm run dev
```

- **Attribution:** [Weather data by Open-Meteo.com](https://open-meteo.com/) ([CC-BY 4.0](https://creativecommons.org/licenses/by/4.0/)).
- **Documentation:** [Architecture Decision Records](docs/ADR.md) · [API Facts & Probes](docs/API_FACTS.md) · [Deployment Guide](docs/DEPLOY.md) · [Accessibility Audit](docs/a11y-report.md) · [Verification & Test Report](docs/VERIFICATION.md)
