# Architecture Decision Records (ADRs) — AEGIS SWARM

This document records the core architectural decisions for **AEGIS SWARM** (`aegis-swarm`), our autonomous emergency response and supply chain logistics platform for disaster relief.

| ADR     | Decision                                          | Problem Statement Pillar                                 |
| ------- | ------------------------------------------------- | -------------------------------------------------------- |
| ADR-001 | Single-container deployment & SSE tick gating     | Continuous real-time monitoring & resilient delivery     |
| ADR-002 | Bounded persistence with memory fallback          | Auditability of autonomous relief orders & overrides     |
| ADR-003 | 4-tier Clef decision ladder & fail-safe holds     | Collaborative specialized AI agents with safe escalation |
| ADR-004 | Prioritized routing chain & quota protection      | Safe delivery routing around disrupted corridors         |
| ADR-005 | Pure deterministic core (`packages/core` zero-IO) | Reproducible resource optimization & fleet telemetry     |

---

## ADR-001: Single-Container Cloud Run Deployment

- **Status:** Accepted
- **Context:** The application requires a low-latency REST + Server-Sent Events (SSE) backend, periodic simulation ticks, and a React Mission Control frontend without complex multi-service orchestration or CORS overhead.
- **Decision:** Package the Hono API server (`apps/server`) and the built static Vite SPA (`apps/web`) into a single multi-stage Docker container (`node:22-slim`, non-root user, listening on `process.env.PORT || 8080`) deployed to Google Cloud Run (`asia-south1`). Both `/demo` and `/live` are served from the same origin via SPA fallback, with `/` redirecting to `/demo`. The `SessionManager` tick loop (250 ms real-time interval) runs **only while at least 1 SSE client is connected**, pausing automatically when there are 0 subscribers.
- **Consequences:**
  - Eliminates cross-origin cookie/CORS complexity and reduces deployment footprint to a single `gcloud run deploy` command.
  - Prevents Cloud Run CPU throttling and wasted compute when no operator is watching a session.
  - Clients must handle `404` session responses after container scale-to-zero or instance restarts by recreating the session.

---

## ADR-002: Firestore via ADC with Memory Fallback

- **Status:** Accepted
- **Context:** Consequential AI decisions, human override items, and daily API/neuron budgets need durable persistence in production on Cloud Run, while local development and CI tests must run offline without GCP credentials or quota spend.
- **Decision:** Use Cloud Firestore authenticated via Application Default Credentials (ADC, no key-file in git) for three collections/documents: `audit_log` (consequential decisions only), `override_queue`, and `meta/budget-YYYY-MM-DD` (batched every 30 s). Enforce a write governor (`≤ 100` writes/session, `≤ 15,000` writes/day). When `PERSISTENCE=memory` (default in `.env.example`) or ADC is unavailable, fall back cleanly to an in-memory store; `/healthz` reports the active `persistence` mode.
- **Consequences:**
  - Zero-config local development and deterministic unit/integration testing without Firestore emulators or service account JSON files.
  - Bounded Firestore cost and write volume under bursty simulation speeds (`2×` / `4×`).

---

## ADR-003: Tiered Decision Engine (`clef-flash` → `clef` → `gemini-decision-1` → `rules`)

- **Status:** Accepted
- **Context:** Emergency logistics agents must make calibrated, typed judgments (`score`, `choice`, `noul`) under strict latency budgets, free-tier neuron quotas (10,000 neurons/day), and occasional provider timeouts—while never releasing convoys on uncertain AI output.
- **Decision:** Route every agent decision through `decide()` in the Decision Engine with a 4-tier ladder:
  1. **Tier 1 (`clef-flash`)**: Routine decisions (2.5 s timeout).
  2. **Tier 2 (`clef`)**: Escalates low-confidence questions (`confidence < 0.70` or `|score - rulesLevel| ≥ 2` disagreement) and handles `highStakes: true` calls directly (e.g., vehicle entering a corridor with danger ≥ 2; 4 s timeout).
  3. **Tier 3 (`gemini-decision-1`)**: Google Gemini structured decision fallback on Cloudflare error, timeout, or daily neuron cap (`CLEF_DAILY_NEURON_CAP=8000`; 3 s timeout).
  4. **Tier 4 (`rules`)**: Pure deterministic TypeScript baseline if all remote providers fail.
     If confidence remains `< 0.70` after `clef` escalation, the engine creates an `OverrideItem` in the Human Override Queue and **immediately applies `safeDefaults` (hold / close)**.
- **Consequences:**
  - Preserves ~80% of daily Clef neuron quota by reserving the 27B `clef` model for escalations and high-stakes corridor releases.
  - Guarantees `decide()` always returns a valid `DecisionResult` and never throws to agents or leaves convoys in an unsafe state.

---

## ADR-004: Google Maps JS + Routes API with Leaflet/OSM & Baked/OSRM Fallback

- **Status:** Accepted
- **Context:** Real road-network geometry and alternative detours around flooded Hyderabad corridors are essential, but unrestricted Google Maps JS and Routes API calls during development and automated testing would rapidly exhaust API quotas.
- **Decision:** Implement a prioritized routing chain: **baked routes JSON (`data/baked-routes.json`) → Google Routes API (`computeRoutes` with `computeAlternativeRoutes`) → OSRM emergency fallback → last baked baseline**. Protect quota with `ROUTES_DAILY_CAP=40`, a 6-hour `(origin, dest, variant)` cache, and `MAP_PROVIDER=leaflet` as the development default in `.env.example` (`MAP_PROVIDER=auto` in Cloud Run production, delivering `MAPS_API_KEY` at runtime via `/api/config`).
- **Consequences:**
  - Local development, CI, and `/demo` runs consume zero Google Maps/Routes quota while preserving realistic Hyderabad road polylines.
  - Production deployments gain Google Maps JS rendering and live alternative-route calculation with automatic fallback if the daily cap is reached.

---

## ADR-005: Pure Deterministic Core (`packages/core` Zero-IO Invariant)

- **Status:** Accepted
- **Context:** Mixing network calls, filesystem IO, and `Date.now()`/`Math.random()` inside domain logic makes flood-response simulations flaky, hard to test, and prone to race conditions across parallel agent development.
- **Decision:** Enforce a strict zero-IO boundary in `packages/core`: no network calls, no filesystem reads/writes, and no non-deterministic globals. Model simulation state as an event-sourced `World` updated by pure reducers, driven by a seeded `mulberry32` PRNG and explicit `SimClock` timestamps. All external data (Open-Meteo, Clef, Gemini, Routes, Firestore) lives in `apps/server` and passes validated `zod` schemas into `packages/core`.
- **Consequences:**
  - `/demo` scenarios (`cloudburst`) are 100% reproducible given a seed and command sequence.
  - Core geo math, inventory ledgers, hysteresis rules, and agent logic run in milliseconds under Vitest without mocking network or disk IO.
