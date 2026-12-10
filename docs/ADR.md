# Architecture Decision Records (ADRs) — AEGIS SWARM

This document records the core architectural decisions for **AEGIS SWARM** (`aegis-swarm`), an autonomous emergency response and supply chain logistics platform for disaster relief.

| ADR     | Decision                                                  | Problem Statement Pillar                                 |
| ------- | --------------------------------------------------------- | -------------------------------------------------------- |
| ADR-001 | Single-container deployment & SSE tick gating             | Continuous real-time monitoring & resilient delivery     |
| ADR-002 | Bounded in-memory state with planned Firestore hook       | Auditability of autonomous relief orders & overrides     |
| ADR-003 | 4-tier Clef decision ladder & fail-safe holds             | Collaborative specialized AI agents with safe escalation |
| ADR-004 | Tactical vector map, optional Google Maps & routing chain | Safe delivery routing around disrupted corridors         |
| ADR-005 | Pure deterministic core (`packages/core` zero-IO)         | Reproducible resource optimization & fleet telemetry     |

---

## ADR-001: Single-Container Deployment & SSE Tick Gating

- **Status:** Accepted
- **Context:** The platform requires a low-latency REST + Server-Sent Events (SSE) backend, periodic simulation ticks, and a React Mission Control frontend without multi-service orchestration or CORS overhead.
- **Decision:** Package the Hono API server (`apps/server`) and built static Vite SPA (`apps/web`) into a single multi-stage Docker container (`node:22-slim`, non-root `node` user, listening on `process.env.PORT || 8080`, graceful `SIGTERM`/`SIGINT` shutdown) deployable to Google Cloud Run (`asia-south1`) or Docker hosts such as Render. Both `/demo` and `/live` are served from the same origin via SPA fallback, with `/` redirecting to `/demo`. `SessionManager` runs its 250 ms tick loop **only while at least 1 SSE client is connected**, suppresses tick broadcasts while paused, serializes per-session mutations, and evicts idle sessions after 20 minutes of client inactivity.
- **Consequences:**
  - Eliminates cross-origin CORS complexity and deploys via a single `Dockerfile`.
  - Prevents wasted CPU when no operator is watching or when a simulation is paused.
  - Clients handle `404` session responses after container restarts by recreating the session (capped at 2 consecutive automatic retries).

---

## ADR-002: Bounded In-Memory Store with Planned Firestore Hook

- **Status:** Accepted (in-memory active; Firestore adapter planned)
- **Context:** Local development, CI, and container demos must run cleanly with zero GCP credentials or billing exposure while bounding memory growth.
- **Decision:** Keep session worlds, SSE ring buffers (`500` frames), and `BudgetGovernor` counters in bounded in-memory structures (`MAX_SESSIONS_TOTAL=50`, `MAX_SESSIONS_PER_IP=3`, `MAX_SUBSCRIBERS_PER_SESSION=10`) with cleanup on session deletion and disposal. `PERSISTENCE=memory` is the active default; `PERSISTENCE=firestore` is accepted as a configuration hook in `env.ts` for future Cloud Firestore ADC integration and does not currently persist across restarts.
- **Consequences:**
  - Zero-config local development and deterministic testing without Firestore emulators or key files in Git.
  - Session and budget counters reset on process restart until a durable Firestore adapter is implemented.

---

## ADR-003: 4-Tier Decision Engine (`clef-flash` → `clef` → `gemini-decision-1` → `rules`)

- **Status:** Accepted
- **Context:** Emergency logistics agents need calibrated, typed judgments (`score`, `choice`, `noul`) under strict latency budgets and daily free-tier neuron caps (`CLEF_DAILY_NEURON_CAP=8000`)—while never releasing convoys on uncertain or hallucinated AI output.
- **Decision:** Route every agent decision through `decide()` in [engine.ts](../apps/server/src/decision/engine.ts):
  1. **Tier 1 (`clef-flash`):** Routine decisions (`2.5 s` timeout, 30-min SHA-256 LRU cache).
  2. **Tier 2 (`clef`):** Escalates low-confidence answers (`confidence < 0.70` or `|score - rulesLevel| ≥ 2`) and handles `highStakes: true` calls directly (`4 s` timeout).
  3. **Tier 3 (`gemini-decision-1`):** Structured Google Gemini decision fallback on Cloudflare error, timeout, or neuron cap (`3 s` timeout).
  4. **Tier 4 (`rules`):** Pure deterministic TypeScript baseline if all remote providers fail. Tier 4 `rules` results are **never cached** in the 30-min LRU cache so upstream recovery takes effect immediately.
  - Provider `choice` answers are strictly validated against allowed `criteria` keys.
  - If confidence remains `< 0.70` after `clef` escalation, `decide()` creates an `OverrideItem` in the **Human Override Queue** and immediately applies the question's `safeDefault` (`hold` / `close`).
- **Consequences:**
  - Preserves ~80% of daily Clef neuron quota by reserving the 27B `clef` model for escalations and high-stakes corridor entries.
  - Guarantees `decide()` always returns a valid `DecisionResult` and never releases convoys on unverified or uncertain output.

---

## ADR-004: Tactical Vector Map, Optional Google Maps Overlays & Routing Chain

- **Status:** Accepted
- **Context:** Reliable corridor visualization and hazard-aware detour routing are required without exhausting Google Maps / Routes API quotas during development or testing.
- **Decision:**
  - **Routing Chain (`RoutingService`):** Prefer `data/baked-routes.json` → 6-hour bounded LRU cache (`500` entries) → Google Routes API v2 (`computeRoutes`, capped at `ROUTES_DAILY_CAP=40`) → OSRM emergency fallback → deterministic perpendicular bypass / baseline. Return `NO_SAFE_ROUTE` when all candidates intersect active hazard polygons.
  - **Map Rendering:** Default `MAP_PROVIDER=leaflet` renders the self-contained, keyboard-accessible `TacticalSvgMap` with zero external map tile or key usage. When `MAP_PROVIDER=auto` (or `google`) and `MAPS_API_KEY` is configured, `MapCanvas` renders Google Maps JS with synchronized hazard polygons, route polylines, depots, camps, and vehicle markers, falling back seamlessly to `TacticalSvgMap` if the script fails to load.
- **Consequences:**
  - Local dev and CI spend zero Google Maps/Routes quota.
  - Both vector and Google Maps modes display full corridor telemetry and entity inspection.

---

## ADR-005: Pure Deterministic Core (`packages/core` Zero-IO Invariant)

- **Status:** Accepted
- **Context:** Mixing network calls, filesystem IO, and ambient randomness inside domain logic makes flood-response simulations flaky and hard to test.
- **Decision:** Enforce a zero-IO boundary in `packages/core`: no network calls, no filesystem reads/writes, and no `Date.now()` / `Math.random()`. Simulation state is modeled as an immutable `WorldSnapshot` updated by pure reducers (`applyWorldAction`, `stepWorld`), driven by `mulberry32` PRNG (including pure deterministic UUID fallback in `id.ts` when `crypto.randomUUID` is absent) and explicit `SimClock` timestamps. All external integrations live in `apps/server` and pass Zod-validated inputs into `packages/core`.
- **Consequences:**
  - Core geometry, inventory ledgers, hysteresis rules, and multi-agent state transitions execute in milliseconds under Vitest with zero network or disk mocking.
