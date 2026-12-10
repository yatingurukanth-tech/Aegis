# AEGIS SWARM

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:d6c07c6c00904ecbbd224a7ce5e5d1ee2e5d362bf4601a2b487107e8d0b35306 -->

**Autonomous Emergency Response & Supply Chain Logistics Swarm**

**Domain:** Emergency management · Supply chain logistics · Resource optimisation · Multi-agent collaboration

AEGIS SWARM is an AI-assisted emergency logistics simulation for Hyderabad. Its goal is to help an operator coordinate relief when weather, road conditions and supplies are changing: four specialist agents assess hazards, plan orders across regional depots, check routes and dispatch a simulated fleet. The mission-control interface shows their decisions and lets a human resolve uncertain calls.

**Scope:** Live mode can fetch weather forecasts and river discharge from Open-Meteo. Fleet positions, supplier stock, relief requests and deliveries are simulated in both modes. Hazard boundaries are illustrative, not official flood maps. This is a demonstration, not an operational emergency dispatch service.

## Problem Statement Alignment

| Challenge                                 | What AEGIS demonstrates                                                                                                                                                                                                                                    | Implementation and verification                                                                                                                                              |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Monitor weather and vehicle locations     | In `/live`, cached Open-Meteo weather and GloFAS discharge feed hazard assessment when the provider is available. Simulated vehicle positions and zone states are streamed to the dashboard. The server advances a session while it has an SSE subscriber. | [Weather provider](apps/server/src/providers/openmeteo.ts) · [Session manager](apps/server/src/sessions/manager.ts) · [Provider tests](apps/server/test/providers.test.ts)   |
| Identify supplies from regional suppliers | Seeded depots represent suppliers. The Broker checks unreserved simulated inventory, builds up to three fulfillment candidates, reserves stock and can split an order across depots. Unfilled quantities remain a shortfall.                               | [Inventory ledger](packages/core/src/inventory/ledger.ts) · [Broker](packages/core/src/agents/broker.ts) · [Inventory test](packages/core/test/engine.test.ts)               |
| Route around affected areas               | The Navigator checks routes against active illustrative hazard polygons. The routing service evaluates candidates and bypass waypoints; if it cannot find a route clear of those polygons, it returns `NO_SAFE_ROUTE` for the agent to hold.               | [Navigator](packages/core/src/agents/navigator.ts) · [Routing service](apps/server/src/routing/router.ts) · [Routing tests](apps/server/test/routing.test.ts)                |
| Coordinate orders and deliveries          | Requests trigger planning, stock reservation, vehicle assignment and simulated movement. The dashboard displays orders, fleet state, events and situation briefs; operators can resolve overrides.                                                         | [Commander](packages/core/src/agents/commander.ts) · [World state](packages/core/src/world/worldState.ts) · [Scenario test](apps/server/test/cloudburst.integration.test.ts) |
| Collaborate through specialist AI agents  | Sentinel, Broker, Navigator and Commander exchange typed events and handoffs. The decision engine can use Clef and Gemini when configured, with recorded or deterministic rules as fallbacks and safe defaults for low-confidence decisions.               | [Message bus](packages/core/src/bus/messageBus.ts) · [Decision engine](apps/server/src/decision/engine.ts) · [Decision tests](apps/server/test/decision.test.ts)             |

## How a Relief Request Moves Through the Swarm

1. **Sentinel — monitor:** Combines weather observations and deterministic thresholds with decision results to assess corridor danger and closure. The demo uses a scripted storm; live observations depend on Open-Meteo availability.
2. **Broker — plan:** Evaluates simulated depot stock, shortfalls, estimated travel and hazard exposure to produce fulfillment candidates. It reserves stock for the selected plan.
3. **Commander — dispatch:** Selects a vehicle and records the release decision. Low-confidence decisions can create an override and apply the configured safe default while an operator reviews it.
4. **Navigator — adapt:** Checks a vehicle's route against active hazards and asks the routing service for a detour. The vehicle can be held if a suitable route cannot be found. Agent handoffs and decisions appear in the timeline and swarm panel.

The simulation checks geometry against its known hazard polygons; it cannot establish actual road safety or guarantee a safe delivery.

## Run the Two Modes

Both modes use the same container and `/` redirects to `/demo`.

- **[Demo](https://aegis-cuyy.onrender.com/demo):** A seeded Hyderabad cloudburst, simulated relief requests and controls for rain, hazards, pause and speed.
- **[Live readiness drill](https://aegis-cuyy.onrender.com/live):** Open-Meteo weather and river data when available, plus operator-created simulated relief requests, stock, fleet and deliveries.

Forecasts are cached for 10 minutes and river data for 60 minutes; cached values may be served stale after a provider failure. Decisions and routing depend on configured providers, available quota and fallbacks. The dashboard labels offline mock data if it cannot create a server session.

---

<!-- /coderabbit-ai-generated:v1 --><!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:fb22f764cd2b3aedf29ac47075ebb80e333aa393f245c62b3bbcac00293b6c67 -->

## Architecture

```mermaid
flowchart LR
  UI[React mission control] -->|REST and SSE| API[Hono API]
  API --> SM[Session manager]
  SM --> BUS[Message bus]
  BUS --- S[Sentinel] & B[Broker] & N[Navigator] & C[Commander]
  S & B & N & C --> DE[Decision engine]
  DE --> CF[Clef]
  DE --> GD[Gemini decision fallback]
  DE --> RU[Rules fallback]
  B & C --> HY[Gemini or template briefs]
  N --> RT[Baked, Google Routes, OSRM or fallback]
  SM --> WX[Open-Meteo weather cache]
  SM --> MEM[In-memory session state]
```

The domain code in [packages/core](packages/core/src) contains the inventory, geometry, simulation and agent logic; [apps/server](apps/server/src) supplies HTTP, provider and session adapters; [apps/web](apps/web/src) renders mission control. Typed schemas, explicit adapters, provider budgets and isolated tests keep these responsibilities reviewable.

The [decision engine](apps/server/src/decision/engine.ts) starts with `clef-flash` for routine questions and can escalate low-confidence or high-stakes questions to `clef`. It can fall back to Gemini and then deterministic rules. Persistent uncertainty is surfaced as an override with the question's safe default. Provider calls depend on configuration and availability.

---

<!-- /coderabbit-ai-generated:v1 --><!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:6180456fca637cc621873ab82c34564892de6657c5b8fac84338d08e48933987 -->

## Integrations and Availability

- **Open-Meteo / GloFAS:** forecast and discharge inputs for live mode, with caching and stale responses on supported failure paths.
- **Cloudflare Clef and Google Gemini:** optional remote decision and briefing providers. When unavailable, the server can use recorded decisions, rules or template briefs.
- **Google Maps / Routes and OSRM:** optional map and route providers. The application also supports baked routes, a tactical vector map and deterministic routing fallback. A fallback route is not proof of real-world road safety.
- **Cloud Run / container hosting:** the Dockerfile packages the server and web application in one container. The deployment guide documents Cloud Run; the listed public URL is a Render deployment.
- **Persistence:** sessions and default budget state are in memory. Firestore is a planned integration, not an implemented durable store. Setting `PERSISTENCE=firestore` alone does not persist data; see [ADR-002](docs/ADR.md#adr-002-firestore-via-adc-with-memory-fallback).

---

<!-- /coderabbit-ai-generated:v1 --><!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:2fb5f7d2db956f4a3bbf4a70683e029c60c4ce384bca98c7492804bef048c01c -->

## Code Quality and Verification

- **Separation of responsibilities:** Domain logic, server adapters and UI live in separate workspaces. The [architecture decisions](docs/ADR.md) explain the boundaries and tradeoffs.
- **Typed boundaries:** TypeScript uses strict settings, and Zod schemas validate request and provider data. Tests cover decision escalation, inventory allocation, route intersections, API handling and client session recovery.
- **Failure handling:** The server uses provider timeouts, caches, rate and budget limits; uncertain AI answers can be held for human review. Security headers and request limits are covered by [server route tests](apps/server/test/routes.test.ts).
- **Accessible controls:** Mission control includes keyboard controls, a skip link, semantic landmarks and status text. See the [accessibility report](docs/a11y-report.md) for the fixes documented by the project.

### Evidence in the Test Suite

- [Cloudburst integration test](apps/server/test/cloudburst.integration.test.ts): checks a simulated hour, hazard activation, a manual clear, split-order count and brief generation. It uses rules and baked/fallback routing; it does not verify live providers or physical deliveries.
- [Routing tests](apps/server/test/routing.test.ts): exercise a polygon-crossing route, a bypass and a case with no safe route.
- [Decision tests](apps/server/test/decision.test.ts): check escalation, safe defaults, high-stakes selection and provider fallbacks using mocked responses.
- [Session lifecycle tests](apps/web/test/session-lifecycle.test.ts): check mode changes, replay and stale responses in the client.

Weather attribution: [Open-Meteo.com](https://open-meteo.com/) ([CC-BY 4.0](https://creativecommons.org/licenses/by/4.0/)).

---

<!-- /coderabbit-ai-generated:v1 --><!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:92fa16f58dfaa05bc8df0f2418fa0d854c583ff590618f8ed4dfd7bcdc728c9d -->

## Local Development & Verification

Requires Node.js 22+ and npm 10+. Copy the example environment file and keep provider credentials outside Git. The default map and persistence settings avoid Google Maps and Firestore calls locally. The tests run without real provider credentials.

<!-- /coderabbit-ai-generated:v1 -->

```bash
cp .env.example .env
npm install
npm run format:check && npm run typecheck && npm run lint && npm test
npm run build && npm run check:size && npm run check:secrets
npm run dev
```

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:4146e438c6213129eb4c2d2898c2ebb087e34fe9a3bb8f0236f1f1dfde19439c -->

- **Quota protection:** `MAP_PROVIDER=leaflet` selects the vector map. Routing is configured separately; leave `MAPS_API_KEY` unset or set `ROUTING_PROVIDER=baked` to avoid Google Routes calls locally.

<!-- /coderabbit-ai-generated:v1 -->

- **Docs:** [Architecture Decision Records](docs/ADR.md) · [API Facts & Probes](docs/API_FACTS.md) · [Deployment Guide](docs/DEPLOY.md) · [Accessibility Audit](docs/a11y-report.md)
