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

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:9090406e362b84db8a456afa6d83166490115ac653ee84caa31e21353457d752 -->

## ADR-002: Firestore via ADC with Memory Fallback

- **Status:** Accepted as a design goal; Firestore persistence is not implemented.
- **Context:** Consequential decisions, human overrides and API budgets need durable storage for an operational deployment. Local development and tests also need a bounded, credential-free mode.
- **Planned decision:** Use Firestore with Application Default Credentials for the audit log, override queue and daily budget state, with bounded writes and a memory fallback.
- **Current implementation:** Sessions and the default budget store are in memory. The environment accepts `PERSISTENCE=firestore`, but there is no Firestore store wired into the server. `/healthz` echoes the configured value; it does not verify a durable connection. Process restarts can lose session and budget state.
- **Follow-up:** Implement and test the Firestore adapter, write limits, fallback and health reporting before relying on persistence. See [budget store](../apps/server/src/budget/types.ts), [environment parsing](../apps/server/src/infra/env.ts) and [health endpoint](../apps/server/src/app.ts).

<!-- /coderabbit-ai-generated:v1 -->

---

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:73db9511a5088e9446ddbd4c50e0aa12cf77c8077c8a83ad42faeeecc53fea1c -->

## ADR-003: Tiered Decision Engine (`clef-flash` → `clef` → `gemini-decision-1` → `rules`)

- **Status:** Accepted
- **Goal:** Route agent judgments through typed decisions and apply a safe default when confidence remains low.
- **Decision:** Use `clef-flash` for routine questions and `clef` for low-confidence, rules-disagreement and high-stakes questions. If a provider is unavailable or over budget, try the Gemini decision provider and then a deterministic rules baseline or synthesized safe default.
- **Human review:** For answers classified as low confidence, the engine creates an override and substitutes the question's configured safe default. See the [decision engine](../apps/server/src/decision/engine.ts).
- **Verification and limits:** [Decision tests](../apps/server/test/decision.test.ts) exercise escalation, default application and fallbacks with mocked providers. These tests do not establish model calibration or guarantee physical safety. Provider credentials, service availability, routing inputs and operator actions affect a real deployment.

<!-- /coderabbit-ai-generated:v1 -->

---

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:28f88c5fdfa53302632920884e13d30c7d7ec946e6b0f7a92267eff021fa95bf -->

## ADR-004: Map and Routing Fallbacks

- **Status:** Accepted
- **Context:** The simulation needs candidate routes around flood corridors while limiting external API usage.
- **Decision:** Prefer matching baked routes, then use cached candidates, Google Routes when configured and within budget, OSRM when enabled, and a deterministic fallback. The route checker tests candidates against active illustrative hazard polygons and can return `NO_SAFE_ROUTE`.
- **Map rendering:** Google Maps is optional. With the default `MAP_PROVIDER=leaflet` setting or when Google Maps is unavailable, the UI displays its tactical SVG map.
- **Consequences:** A six-hour route cache and daily Google Routes cap limit calls. Candidate geometry and illustrative hazards do not establish actual road conditions or guarantee physical safety. See [routing implementation](../apps/server/src/routing/router.ts) and [routing tests](../apps/server/test/routing.test.ts).

<!-- /coderabbit-ai-generated:v1 -->

---

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:57af52afd82629be9aeb940a4ca66dd46d19fffd0055b75a24118161bf653012 -->

## ADR-005: Pure Deterministic Core (`packages/core` Zero-IO Invariant)

- **Status:** Accepted
- **Context:** Mixing network calls, filesystem I/O and nondeterministic inputs with domain calculations makes simulations harder to test and reproduce.
- **Decision:** Keep network and filesystem I/O in `apps/server` and pass validated data into `packages/core`. Keep domain calculations, the world reducer and seeded simulation logic separate from provider calls.
- **Current implementation:** The shared [ID helper](../packages/core/src/utils/id.ts) uses random IDs, so complete event streams are not byte-for-byte reproducible from the seed alone.
- **Consequences:** Fixed inputs enable repeatable tests of weather curves, geometry, inventory, motion and hysteresis without real provider calls.

<!-- /coderabbit-ai-generated:v1 -->
