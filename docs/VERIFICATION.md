# AEGIS SWARM — Test Suite & Verification Report

This document records every automated verification check and all **120 unit, integration, and UI tests** across **20 test files** executed against `main`.

## 1. Repository & Build Verification Gates

| Check                         | Command                              | Outcome | Observed Output                                                                  |
| :---------------------------- | :----------------------------------- | :------ | :------------------------------------------------------------------------------- |
| **Single-Branch & Remote**    | `node scripts/verify-submission.mjs` | PASS    | Only `main` / `origin/main` (`https://github.com/yatingurukanth-tech/Aegis.git`) |
| **Repo Size Cap (`< 10 MB`)** | `npm run check:size`                 | PASS    | Tracked `1.15 MB`, `.git` `1.03 MB`, combined `2.18 MB` (`< 10 MB` cap)          |
| **Secret Scan (+ History)**   | `npm run check:secrets -- --history` | PASS    | Scanned `179` files + full Git history (`0` alerts)                              |
| **Formatting**                | `npm run format:check`               | PASS    | All matched files conform to `.prettierrc`                                       |
| **Strict Typecheck**          | `npm run typecheck`                  | PASS    | `@aegis/core`, `@aegis/server`, `@aegis/web`, and root `tsconfig.json`           |
| **Linting**                   | `npm run lint`                       | PASS    | ESLint (`0` errors, `0` warnings)                                                |
| **Production Build**          | `npm run build`                      | PASS    | Built `@aegis/core`, `@aegis/server`, `@aegis/web` (`vite build`)                |
| **Full Test Suite**           | `npx vitest run --reporter=verbose`  | PASS    | **20 test files, 120 tests passed**                                              |

---

## 2. Complete Test Inventory (`20` Files · `120` Tests)

### `@aegis/core` (`7` files · `31` tests)

1. **`packages/core/test/smoke.test.ts` (`1` test)**
   - `@aegis/core bootstrap > exposes project constants and mode schema` — **PASS**
2. **`packages/core/test/schemas.test.ts` (`13` tests)**
   - `utils: newId and sanitizeNote > generates unique valid IDs <= 100 chars matching [A-Za-z0-9_.-]` — **PASS**
   - `utils: newId and sanitizeNote > falls back cleanly when crypto.randomUUID is unavailable` — **PASS**
   - `utils: newId and sanitizeNote > strips control chars, trims, and truncates notes` — **PASS**
   - `geo and domain schema round-trips > validates geo schemas` — **PASS**
   - `geo and domain schema round-trips > validates all domain entity schemas via JSON round-trip` — **PASS**
   - `decision, event, world, and API schema round-trips > validates DecisionRequest, QuestionSpec, Answer, DecisionResult, DecisionRecord, OverrideItem, SituationBrief` — **PASS**
   - `decision, event, world, and API schema round-trips > validates all 18 AgentEvent types, HandoffPayload, BudgetSnapshot, KpiMetrics, WorldSnapshot` — **PASS**
   - `decision, event, world, and API schema round-trips > validates all Command variants, isDemoOnlyCommand, SseEvents, ApiErrorEnvelope, and REST schemas` — **PASS**
   - `invalid input rejection > rejects negative or non-integer stock values` — **PASS**
   - `invalid input rejection > rejects invalid lat/lng and geometry shapes` — **PASS**
   - `invalid input rejection > rejects danger=5 and invalid danger levels` — **PASS**
   - `invalid input rejection > rejects notes longer than 280 chars` — **PASS**
   - `invalid input rejection > rejects empty commands, error envelopes, and malformed decision payloads` — **PASS**
3. **`packages/core/test/geo.test.ts` (`4` tests)**
   - `geo utilities > computes haversine distance and bearing accurately` — **PASS**
   - `geo utilities > encodes and decodes canonical Google polyline round-trip` — **PASS**
   - `geo utilities > detects point-in-polygon, segment intersection, and polyline-polygon crossing` — **PASS**
   - `geo utilities > inflates polygons radially and interpolates along polylines` — **PASS**
4. **`packages/core/test/seed.test.ts` (`3` tests)**
   - `seed data integrity > validates all seed entities and keeps them inside Hyderabad bbox` — **PASS**
   - `seed data integrity > keeps all depots and camps strictly outside all flood zone polygons` — **PASS**
   - `seed data integrity > configures Central depot with deliberate water shortfall and syncs data/*.json` — **PASS**
5. **`packages/core/test/engine.test.ts` (`3` tests)**
   - `rules, inventory, motion, and cloudburst scenario > computes rulesDanger with underpass bump and 2-step hysteresis` — **PASS**
   - `rules, inventory, motion, and cloudburst scenario > splits water orders across depots when Central depot has a shortfall` — **PASS**
   - `rules, inventory, motion, and cloudburst scenario > advances vehicles at 30 km/h and produces deterministic cloudburst curves` — **PASS**
6. **`packages/core/test/agents.test.ts` (`3` tests)**
   - `MessageBus and 4 autonomous agents > maintains a 500-event ring buffer, replays since seq, and isolates agent errors` — **PASS**
   - `MessageBus and 4 autonomous agents > runs Sentinel, Broker, Navigator, and Commander end-to-end with low-confidence override` — **PASS**
   - `MessageBus and 4 autonomous agents > prevents Navigator infinite reroute loops inside enclosing hazards and respects pending overrides` — **PASS**
7. **`packages/core/test/mockServer.test.ts` (`4` tests)**
   - `mockServer fixtures > builds valid demo and live WorldSnapshots that survive JSON round-trip` — **PASS**
   - `mockServer fixtures > validates MOCK_BUDGET_SNAPSHOT` — **PASS**
   - `mockServer fixtures > includes snapshot, tick, budget, and all key agent_event kinds in MOCK_SSE_EVENTS` — **PASS**
   - `mockServer fixtures > formats and parses the full mock SSE stream cleanly` — **PASS**

### `@aegis/server` (`9` files · `70` tests)

8. **`apps/server/test/infra.test.ts` (`16` tests)**
   - `infra/errors > classifies retryability accurately via isRetryableCode` — **PASS**
   - `infra/errors > constructs ProviderError with metadata and cause` — **PASS**
   - `infra/errors > builds standardized API errorEnvelope payloads` — **PASS**
   - `infra/logger > writes Cloud Logging JSON entries with severity, service, timestamp, and bound requestId` — **PASS**
   - `infra/logger > respects log severity thresholds and routes default logger to process streams` — **PASS**
   - `infra/logger > redacts sensitive keys, inline AIza keys, Bearer tokens, and query params` — **PASS**
   - `infra/env > treats missing or empty optional keys as undefined and marks providers off without crashing` — **PASS**
   - `infra/env > requires both Cloudflare credentials for clef provider and activates providers when present` — **PASS**
   - `infra/env > caches env in getEnv and clears via resetEnvCache` — **PASS**
   - `infra/circuit-breaker > opens after threshold failures, transitions to half_open after cooldown, guards single probe, and recovers` — **PASS**
   - `infra/circuit-breaker > re-opens when half_open probe fails and supports reset()` — **PASS**
   - `infra/fetchJson > retries 5xx, 429, and network errors with full-jitter exponential backoff` — **PASS**
   - `infra/fetchJson > times out without retrying by default when timeoutMs elapses` — **PASS**
   - `infra/fetchJson > retries timeout only when retryOnTimeout is true and respects external AbortSignal` — **PASS**
   - `infra/fetchJson > never retries 401, 403, 400, invalid JSON, or Zod schema mismatch` — **PASS**
   - `infra/fetchJson > integrates with CircuitBreaker without counting retries twice or tripping on 400/schema` — **PASS**
9. **`apps/server/test/budget.test.ts` (`15` tests)**
   - `estimateClefNeurons > returns usage.neurons directly when provided` — **PASS**
   - `estimateClefNeurons > computes exact neurons from inputTokens using 02_CLEF_DECISION_SPEC §9 rates` — **PASS**
   - `estimateClefNeurons > falls back to Math.ceil(charCount / 4) tokens when inputTokens is absent` — **PASS**
   - `BudgetGovernor — day rollover > resets cfNeuronsUsed on UTC midnight while preserving Pacific-day counters (PST)` — **PASS**
   - `BudgetGovernor — day rollover > resets Google counters on America/Los_Angeles midnight while preserving cfNeuronsUsed (PST & PDT)` — **PASS**
   - `BudgetGovernor — daily and session caps > enforces daily caps for cf_neurons, gemini_decisions, hydrogen_calls, and maps_calls` — **PASS**
   - `BudgetGovernor — daily and session caps > enforces per-session 20/min rolling rate limit and 400 decision cap across cf + gemini` — **PASS**
   - `BudgetGovernor — daily and session caps > enforces per-session hydrogen cap of 20` — **PASS**
   - `BudgetGovernor — BudgetStore init and dirty flush > loads matching day state on init and flushes only when dirty` — **PASS**
   - `BudgetGovernor — BudgetStore init and dirty flush > retains dirty flag and logs warning if BudgetStore.saveDayState fails` — **PASS**
   - `extractClientIp > extracts the rightmost valid IP from X-Forwarded-For string or array headers` — **PASS**
   - `extractClientIp > supports Fetch Headers and IPv6 addresses` — **PASS**
   - `extractClientIp > returns fallbackIp or "unknown" when X-Forwarded-For is absent or invalid` — **PASS**
   - `TokenBucketRateLimiter > allows burst up to capacity, computes retryAfterS on exhaustion, and refills over time` — **PASS**
   - `TokenBucketRateLimiter > evicts stale buckets lazily and caps bucket map size at maxBuckets` — **PASS**
10. **`apps/server/test/providers.test.ts` (`5` tests)**
    - `OpenMeteoClient > parses 4-cell forecast and 2-station GloFAS flood ratio from probed fixtures` — **PASS**
    - `OpenMeteoClient > deduplicates concurrent in-flight requests and serves SWR stale cache on upstream failure` — **PASS**
    - `ClefClient > unwraps REST result envelope and normalizes noul, choice, and weighted score` — **PASS**
    - `ClefClient > maps 401/429/schema errors to ProviderError` — **PASS**
    - `GeminiDecisionClient > normalizes level_N score probabilities and usageMetadata` — **PASS**
11. **`apps/server/test/decision.test.ts` (`6` tests)**
    - `DecisionEngine > normalizes state (1dp, sorted keys, no timestamps) and hits 30m LRU cache` — **PASS**
    - `DecisionEngine > escalates only low-confidence or rules-disagreement subset to clef, and emits OverrideItem + safeDefault if still low` — **PASS**
    - `DecisionEngine > goes straight to clef when highStakes is true` — **PASS**
    - `DecisionEngine > falls back to gemini-decision-1 when Clef fails or budget is exhausted, and to rules when Gemini fails` — **PASS**
    - `DecisionEngine > returns recorded fixture when stateHash matches data/clef-recorded` — **PASS**
    - `DecisionEngine > resolves data files from data/ regardless of cwd` — **PASS**
12. **`apps/server/test/hydrogen.test.ts` (`10` tests)**
    - `HydrogenClient (gemini-4-hydrogen) > sends the official Interactions API request and parses writeBrief response` — **PASS**
    - `HydrogenClient (gemini-4-hydrogen) > supports writePoRationale across outputs, output_text, and candidates response envelopes` — **PASS**
    - `HydrogenClient (gemini-4-hydrogen) > caches by normalized SHA-256 hash without consuming session cap or budget on cache hit` — **PASS**
    - `HydrogenClient (gemini-4-hydrogen) > evicts least-recently-used entries when maxCacheEntries is exceeded` — **PASS**
    - `HydrogenClient (gemini-4-hydrogen) > enforces default <= 20 calls per session and falls back to template on 21st call` — **PASS**
    - `HydrogenClient (gemini-4-hydrogen) > respects budgetHook denial and falls back to template without invoking fetch` — **PASS**
    - `HydrogenClient (gemini-4-hydrogen) > falls back gracefully to template on missing API key, HTTP 500, timeout, network error, and malformed JSON` — **PASS**
    - `HydrogenClient (gemini-4-hydrogen) > does not cache template fallbacks and recovers on subsequent healthy response` — **PASS**
    - `HydrogenClient (gemini-4-hydrogen) > strips HTML tags and ASCII control characters and clamps all output arrays and lengths` — **PASS**
    - `HydrogenClient (gemini-4-hydrogen) > sanitizes untrusted input fields before sending to Hydrogen and in template fallback, and never logs apiKey` — **PASS**
13. **`apps/server/test/routing.test.ts` (`3` tests)**
    - `RoutingService > serves baked routes with zero external network calls` — **PASS**
    - `RoutingService > uses Google Routes when key & budget allow, caches for 6h, and falls back to OSRM on cap` — **PASS**
    - `RoutingService > finds a perpendicular bypass detour when baseline hits an active hazard, or returns NO_SAFE_ROUTE` — **PASS**
14. **`apps/server/test/healthz.test.ts` (`7` tests)**
    - `@aegis/server healthz and SPA serving > returns 200 ok payload on GET /healthz` — **PASS**
    - `@aegis/server healthz and SPA serving > redirects GET / to /demo with 302` — **PASS**
    - `@aegis/server healthz and SPA serving > serves SPA index.html for /demo and /live with 200` — **PASS**
    - `@aegis/server healthz and SPA serving > serves HEAD /demo without body` — **PASS**
    - `@aegis/server healthz and SPA serving > serves a JavaScript asset with the production cache policy` — **PASS**
    - `@aegis/server healthz and SPA serving > returns 404 JSON (not SPA HTML) for unknown /api/* routes` — **PASS**
    - `@aegis/server healthz and SPA serving > returns 404 JSON for missing /assets/* files and blocks traversal attempts` — **PASS**
15. **`apps/server/test/routes.test.ts` (`7` tests)**
    - `Server REST, Security & SSE routes > serves /healthz, /api/config, /api/scenarios, /api/budget with security headers` — **PASS**
    - `Server REST, Security & SSE routes > creates sessions, enforces 3/IP limit, and returns 404/400/413 envelopes` — **PASS**
    - `Server REST, Security & SSE routes > enforces per-IP 30 req/min rate limit using rightmost X-Forwarded-For` — **PASS**
    - `Server REST, Security & SSE routes > streams SSE snapshot and supports Last-Event-ID replay without compression` — **PASS**
    - `Server REST, Security & SSE routes > serves on-demand brief, handles create_request & resolve_override conflicts, and blocks path traversal` — **PASS**
    - `Server REST, Security & SSE routes > propagates live Open-Meteo cell-* telemetry into zoneStates in /live mode` — **PASS**
    - `Server REST, Security & SSE routes > rejects malformed sessionId and oversized chunked streams without Content-Length` — **PASS**
16. **`apps/server/test/cloudburst.integration.test.ts` (`1` test)**
    - `Cloudburst 60 sim-min end-to-end integration > runs 60 sim-min headlessly in <5s with Musi hazard activate/clear, Central split, safe reroute, Begumpet override, and brief` — **PASS**

### `@aegis/web` (`4` files · `19` tests)

17. **`apps/web/test/app.test.ts` (`1` test)**
    - `@aegis/web bootstrap > resolves workspace core dependency` — **PASS**
18. **`apps/web/test/sse-router.test.ts` (`5` tests)**
    - `P29 router, SSE client & Zustand store > parses /demo and /live paths cleanly` — **PASS**
    - `P29 router, SSE client & Zustand store > triggers onSessionNotFound when SSE stream returns 404` — **PASS**
    - `P29 router, SSE client & Zustand store > tracks Last-Event-ID from SSE frames` — **PASS**
    - `P29 router, SSE client & Zustand store > updates Zustand store on snapshot and tick` — **PASS**
    - `P29 router, SSE client & Zustand store > backs off reconnects when an empty 200 stream closes immediately` — **PASS**
19. **`apps/web/test/session-lifecycle.test.ts` (`5` tests)**
    - `mission control session lifecycle > discards a previous mode response after a newer session connects` — **PASS**
    - `mission control session lifecycle > does not recreate a replacement session when an obsolete command returns 404` — **PASS**
    - `mission control session lifecycle > keeps replayed timeline entries without rewinding the new stream snapshot` — **PASS**
    - `mission control session lifecycle > keeps the reset snapshot when a refresh from before the reset arrives late` — **PASS**
    - `mission control session lifecycle > refreshes deliveries and coalesces changes that arrive during a refresh` — **PASS**
20. **`apps/web/test/components.test.ts` (`8` tests)**
    - `AEGIS SWARM Web UI & Mock SSE integration > renders full mission control layout with skip link, landmarks, tables, and attribution` — **PASS**
    - `AEGIS SWARM Web UI & Mock SSE integration > executes demo commands and rejects demo-only commands in live mode` — **PASS**
    - `AEGIS SWARM Web UI & Mock SSE integration > normalizes @aegis/core P4 WorldSnapshot fields (simTimeS, paused, fleet, weatherObs)` — **PASS**
    - `AEGIS SWARM Web UI & Mock SSE integration > renders /live mode with honest scope label and attribution` — **PASS**
    - `AEGIS SWARM Web UI & Mock SSE integration > wires live /api/config, /api/sessions, /commands, /stream and recreates on 404` — **PASS**
    - `AEGIS SWARM Web UI & Mock SSE integration > decodes encoded route polylines, normalizes briefs, and hides main on mobile timeline tab` — **PASS**
    - `AEGIS SWARM Web UI & Mock SSE integration > renders accessible ARIA roles across MapCanvas, DispatchBoard, TimelinePanel, OverrideDrawer, DecisionModal, and WeatherCharts` — **PASS**
    - `AEGIS SWARM Web UI & Mock SSE integration > preserves SwarmPanel decision lookup after non-decision handoffs and clears store errors` — **PASS**
