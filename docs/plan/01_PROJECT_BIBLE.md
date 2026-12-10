# 01 — PROJECT BIBLE (AEGIS SWARM)

## 1. One-liner

A web mission-control app where four specialised agents (Sentinel, Broker, Navigator, Commander) watch weather/river data, plan relief-supply orders, reroute trucks around flood zones and escalate uncertain calls to a human — with **Cloudflare Clef** as the decision engine at the core of every agent.

## 2. Honest scope (state this in README + UI)

Real: weather (Open-Meteo), river discharge (GloFAS via Open-Meteo), maps, routes, AI decisions. Simulated: fleet GPS, warehouse stock, relief requests, scripted storm (Demo). Flood zones are **illustrative**, not official flood maps.

## 3. Modes

|              | `/demo`                                         | `/live`                                  |
| ------------ | ----------------------------------------------- | ---------------------------------------- |
| Weather      | Scripted storm (deterministic, seeded)          | Real Open-Meteo, server cached 10 min    |
| Clock        | 1 real s = 20 sim s (1×,2×,4×)                  | real time 1×                             |
| Hazards      | Scenario script + manual injection              | Only if real thresholds are exceeded     |
| Fleet/stock  | simulated                                       | simulated (labelled)                     |
| User actions | rain slider, inject/clear hazard, pause, reset  | create relief request, resolve overrides |
| Clef         | live calls + decision cache + recorded fixtures | live calls + cache                       |

Root `/` redirects to `/demo`. Both served by the same Cloud Run service (SPA fallback).

## 4. Architecture

```mermaid
flowchart LR
 UI[React Mission Control] -->|REST + SSE| API
 subgraph CloudRun[Cloud Run: aegis-swarm]
  API[Hono API] --> SM[SessionManager]
  SM --> BUS[Event Bus]
  BUS --- S[Sentinel] & B[Broker] & N[Navigator] & C[Commander]
  S & B & N & C --> DE[Decision Engine]
  DE --> CF[(Clef-flash / Clef)]
  DE --> GD[(Gemini Decision 1)]
  DE --> RU[Rules fallback]
  B & C --> HY[(Gemini 4 Hydrogen text)]
  N --> RT[Routing Service]
  RT --> BK[(baked routes JSON)]
  RT --> GR[(Google Routes)]
  RT --> OS[(OSRM emergency)]
  S --> WX[Weather cache] --> OM[(Open-Meteo)]
  SM --> FS[(Firestore)]
 end
 UI --> MAP[Google Maps JS / Leaflet fallback]
```

## 5. Stack

TypeScript strict everywhere, Node 22, npm workspaces. Server: Hono + `@hono/node-server` + zod. Web: React + Vite + Tailwind + Zustand (no chart lib; hand-rolled SVG). Tests: Vitest, Testing Library, axe. Google: Cloud Run, Maps JS, Routes API, Gemini (Hydrogen, Decision 1), Firestore, Secret Manager, Cloud Logging (structured JSON stdout). Non-Google: Cloudflare Clef, Open-Meteo, OSM tiles (fallback only).

## 6. Repo layout (keep < 10 MB, one branch `main`)

```
AGENTS.md  README.md  Dockerfile  .dockerignore  .gitignore  .env.example
package.json (workspaces)  tsconfig.base.json  eslint.config.js
.github/workflows/ci.yml
packages/core/     pure TS: schemas, geo, world, inventory, motion, rules, scenarios, agents' pure logic (no IO)
apps/server/       Hono API, providers (clef, gemini, openmeteo, routing), session host, stores
apps/web/          Vite React UI
data/              zones, depots, camps, fleet, weather-cells, baked-routes, clef-recorded, eval (all small JSON)
scripts/           probe/, bake-routes.ts, simulate.ts, eval-clef.ts, record-clef.ts, check-size.sh, check-secrets.sh, verify-submission.sh
docs/plan/ docs/*.md
```

## 7. Domain model (zod in `packages/core/src/schemas`)

- `LatLng {lat,lng}`; `Zone {id,name,kind:'river'|'lake'|'underpass'|'nala'|'lowlying',center,radiusM,polygon,cellId,vulnerability:0|1}`
- `ZoneState {zoneId, rainMmH, rain3hMm, rain24hMm, windKph, dischargeRatio?, danger:0-4, dangerProbs?, closure:boolean, source:'clef-flash'|'clef'|'gemini-decision-1'|'rules'|'recorded', updatedSim}`
- `Hazard {id, zoneId, polygon(inflated), level, activatedSim, clearedSim?}`
- `Depot {id,name,loc,stock:{water_l,food_kits,med_kits,generators}}`; `Camp {id,name,loc}`
- `ReliefRequest {id,campId,items,priority:'low'|'normal'|'high'|'critical',note?(<=280, sanitized),createdSim}`
- `PurchaseOrder {id,requestId,lines:[{depotId,item,qty}],shortfall,rationale,decisionId}`
- `Vehicle {id,type,capacity,homeDepotId,loc,state:'idle'|'loading'|'enroute'|'holding'|'delivered'|'returning',routeId?,progressM,cargo}`
- `RoutePlan {id,vehicleId,fromId,toId,polyline,distanceM,durationS,variant:'baseline'|'detour',source:'baked'|'google'|'osrm'|'fallback',hazardsHit:string[]}`
- `DecisionRecord`, `OverrideItem {id,decisionId,questionId,context,options,safeDefault,status,resolvedBy?}` (see 02)
- `AgentEvent {id,seq,simTime,agent,type,summary,parentId?,payload,decisionId?}`
  Event types: `weather.updated hazard.activated hazard.cleared order.requested order.planned dispatch.released vehicle.assigned route.blocked route.replanned vehicle.held vehicle.resumed delivery.completed override.requested override.resolved agent.handoff agent.error brief.generated budget.updated`.

## 8. Agents (contract)

| Agent                                                                                                                                                                                                                       | Inputs                                    | Deterministic part                                         | Clef questions (see 02)                                               | Emits                                                            |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- | ---------------------------------------------------------- | --------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Weather & Hazard Sentinel                                                                                                                                                                                                   | WeatherCell obs, river ratio, zones       | rule baseline level, hysteresis, polygon inflation         | per-zone `danger` score + `closure` noul; global `storm_phase` choice | weather.updated, hazard.*                                        |
| Supply & Inventory Broker                                                                                                                                                                                                   | `order.requested`, stock, baseline routes | stock ledger, candidate plan generation, constraint filter | `plan_choice` choice, `urgency` score                                 | order.planned (+Hydrogen PO rationale)                           |
| Safe-Route Navigator                                                                                                                                                                                                        | vehicles, routes, hazards                 | polyline∩hazard geometry, alternatives search, hold logic  | `detour_choice` choice, `detour_stays_safe` noul                      | route.blocked/replanned, vehicle.held                            |
| Dispatch Commander                                                                                                                                                                                                          | planned orders, route risk, decisions     | vehicle assignment cost, KPI, override queue               | `release` choice, `priority` score, `needs_human` noul                | vehicle.assigned, dispatch.released, override.*, brief.generated |
| Every cross-agent message emits `agent.handoff {from,to,reason}` → "Handoff Ledger" in UI. Any decision with confidence < 0.70 after escalation → Human Override Queue; the safe default (hold/close) is applied meanwhile. |

## 9. SSE protocol

`GET /api/sessions/:id/stream` → `event: snapshot` (full world, once), `event: tick` (`{seq,simTime,vehicles:[{id,lat,lng,heading,state,progressM}],zones:[{id,danger,closure}]}`), `event: agent_event`, `event: budget`. `id:` = seq, heartbeat comment every 15 s. Support `Last-Event-ID` replay from 500-event ring buffer. Do NOT compress this route. Client interpolates vehicle motion with requestAnimationFrame.

## 10. REST API (zod-validated, errors `{error:{code,message,requestId}}`)

`GET /healthz` · `GET /api/config` (`{mapsKey?, mapProvider, modes, flags, version}`) · `GET /api/scenarios` · `POST /api/sessions {mode,scenarioId?,seed?}` · `GET /api/sessions/:id/snapshot` · `POST /api/sessions/:id/commands` (discriminated union: `pause|resume|speed|reset|set_rain|inject_hazard|clear_hazard|create_request|resolve_override`; demo-only commands rejected in live) · `GET /api/budget` · `GET /api/sessions/:id/brief` · (stretch) `POST /api/field-report`.
Limits: body 64 KB; 30 req/min/IP; 3 sessions/IP; 50 sessions total; idle TTL 20 min. IP = **rightmost** `X-Forwarded-For` entry on Cloud Run (comment the assumption; unit test).

## 11. Simulation

Seeded `mulberry32`. `SimClock {simMs, speed}`; tick every 250 ms real; sim advance = dtReal × 20 × speed. Tick loop runs **only while ≥1 SSE client is connected** (Cloud Run throttles CPU otherwise). Vehicles avg 30 km/h, advance along decoded polyline by distance. Scenario = `ScenarioScript {id, durationSimS, weatherAt(t), riverAt(t), events[]}`; pure and unit-tested.
**Scenario `cloudburst` (60 sim-min ≈ 3 real min at 1×):** t0 drizzle 1 mm/h → t10 12 → t20 35 → t30 peak 62 mm/h → t45 falling 15 → t60 4. River ratio 1→8 peak t35. Zones activate in order: Musi Puranapul (t24), Mehdipatnam underpass (t28), Kukatpally nala (t34). Seeded events: 3 relief requests (t2, t12, t26); Central depot short on water → split order; one truck's route crosses Musi corridor → reroute; Begumpet underpass held at borderline rain 18 mm/h rising → forces low-confidence → override queue; reopen after t48; end-of-run mission report.
Optional scenario `archive-replay`: real Open-Meteo archive hourly rain for Oct 2020 Hyderabad event stored as ≤30 KB JSON, labelled "real data, ERA5 25 km, scaled ×N". Cut if short on time.

## 12. Seed data (approximate; MUST verify on the map; unit test: all points in bbox lat 17.2–17.7, lng 78.2–78.75; depots/camps outside zone polygons)

Zones (id, lat, lng, radiusM): musi-attapur 17.3675,78.4255,600 · musi-puranapul 17.3690,78.4700,500 · musi-chaderghat 17.3805,78.4985,600 · musi-amberpet 17.3925,78.5260,600 · hussainsagar-tankbund 17.4130,78.4735,700 · kukatpally-nala 17.4880,78.4150,600 · mehdipatnam-underpass 17.3930,78.4400,400 · begumpet-underpass 17.4410,78.4640,400 · saroornagar-lake 17.3515,78.5320,700 · lbnagar-lowlying 17.3490,78.5520,600 · uppal-nala 17.4050,78.5580,500 · gachibowli-lowlying 17.4350,78.3500,500.
Depots: dep-north-medchal 17.6300,78.4800 · dep-west-patancheru 17.5300,78.2650 · dep-south-shamshabad 17.2600,78.4000 · dep-east-ghatkesar 17.4400,78.6800 · dep-central-bolarum 17.4700,78.5100. (Central deliberately short on water.)
Camps: camp-lbnagar 17.3380,78.5600 · camp-mehdipatnam 17.3950,78.4300 · camp-kukatpally 17.4950,78.4000 · camp-uppal 17.4000,78.5650 · camp-malakpet 17.3750,78.5100 · camp-gachibowli 17.4420,78.3600.
Fleet: veh-tanker-1/2 (water 10000 L), veh-truck-1/2 (food 400 + meds 150), veh-medvan-1 (meds 300), veh-gen-1 (generators 4).
Weather cells (4 sample points, zones map to nearest): north 17.48,78.46 · centre 17.385,78.4867 · west 17.42,78.35 · east 17.40,78.56. Tag all seed items `illustrative:true`.

## 13. Weather (Open-Meteo, server only, attribution link "Weather data by Open-Meteo.com" in UI)

Forecast: `https://api.open-meteo.com/v1/forecast?latitude=a,b,c,d&longitude=…&current=precipitation,wind_speed_10m,wind_gusts_10m&hourly=precipitation,precipitation_probability,wind_speed_10m&past_days=1&forecast_days=2&timezone=Asia%2FKolkata`
Flood: `https://flood-api.open-meteo.com/v1/flood?latitude=…&longitude=…&daily=river_discharge&past_days=60&forecast_days=7` (5 km grid; pick Musi-adjacent points, nudge ±0.1° if flat). `ratio = max(next 7d discharge)/median(past 60d)`.
Archive: `https://archive-api.open-meteo.com/v1/archive?…&hourly=precipitation`.
Cache: forecast 10 min, flood 60 min, stale-while-revalidate up to 6 h, single-flight dedupe, `stale:true` flag shown in UI.
Rule baseline levels (tunable heuristic, documented as such): rate mm/h `<5:0, <15:1, <30:2, <50:3, ≥50:4`; 24 h mm (IMD) `<64.5:0, <115.6:1, <204.5:2, ≥204.5:3`; discharge ratio `<1.5:0, <3:1, <6:2, <10:3, ≥10:4`; `level=min(4,max(parts)+bump)` where bump=1 for underpass/lowlying when rate ≥15.

## 14. Routing strategy

Chain: **baked JSON → Google Routes (`routes.googleapis.com/directions/v2:computeRoutes`, `computeAlternativeRoutes`, field mask polyline+duration+distance) → OSRM demo (`router.project-osrm.org`, lng,lat order) → last baked baseline**. Daily cap `ROUTES_DAILY_CAP=40`; cache (origin,dest,variant) 6 h. Safe-route algorithm: get alternatives → drop those intersecting inflated hazards → pick min duration; if none, compute bypass via-waypoints ±(hazard radius+300 m) perpendicular to entry/exit chord (max 2 extra calls) → else `NO_SAFE_ROUTE` → hold + Clef `detour_choice` incl. `hold_in_place`. `scripts/bake-routes.ts` bakes only scenario-required pairs (~12 calls). Maps JS key delivered at runtime via `/api/config`, never committed.

## 15. Persistence

Firestore via ADC (no key file): `audit_log` (consequential decisions only), `override_queue`, `meta/budget-YYYY-MM-DD`. Write governor (≤100/session, ≤15k/day). Falls back to memory; `/healthz` reports `persistence`.

## 16. Frontend UX

Landmarks: header (mode toggle, scenario, speed, pause/reset, **Clef budget meter**, provider badge legend), main = map + right "Dispatch board", left "Swarm panel" (4 agent cards, status, last decision, probabilities bars), bottom "Event timeline + Handoff Ledger" (aria-live polite, throttled), **Override Queue** drawer with Approve / Reject / Hold. Every map fact also exists as a table (vehicles, hazards, routes). Provider badges on each decision: `clef-flash`, `clef`, `gemini-decision-1`, `rules`, `recorded`, `cached`. A11y: skip link, visible focus, WCAG AA contrast (≥4.5:1), status never colour-only (icon+text), `prefers-reduced-motion`, keyboard operable, labels/ARIA on controls, high-contrast theme. Mobile: single column with tabs. System font stack, no external fonts.

## 17. Mapping to the 7 scoring parameters

Code quality: strict TS, pure core, small modules, ADRs · Security: zod everywhere, headers/CSP, rate limits, Secret Manager, no secrets in git, sanitized text · Efficiency: caches, SSE deltas, lazy map, budget governor, no redundant calls · Testing: Vitest core/server/web + scenario integration + a11y test + CI · Accessibility: §16 · Alignment: all four agents + autonomous order/reroute/notify/escalate flow · Google services: Cloud Run, Maps, Routes, Gemini Hydrogen + Decision 1, Firestore, Secret Manager, Cloud Logging.

## 18. Deployment

Multi-stage Dockerfile (node:22-slim; build web+server; prod deps only; non-root; listens on `$PORT`). Deploy from Cloud Shell:

```
gcloud run deploy aegis-swarm --source . --region asia-south1 --allow-unauthenticated \
 --max-instances 2 --concurrency 60 --memory 512Mi --cpu 1 --timeout 3600 \
 --set-env-vars NODE_ENV=production,MAP_PROVIDER=auto,PERSISTENCE=firestore \
 --set-secrets CLOUDFLARE_API_TOKEN=cf-token:latest,GEMINI_API_KEY=gemini-key:latest,MAPS_API_KEY=maps-key:latest,CLOUDFLARE_ACCOUNT_ID=cf-account:latest
```

(Either `asia-south1` or `us-central1` is fine.) Clients must recover from 404 session (instance restart) by recreating the session.

## 19. 3-minute demo script

Open `/demo` → start cloudburst → watch Sentinel raise Musi hazard (Clef probabilities) → Broker splits an order → Navigator reroutes a convoy (route card "why") → ambiguous underpass lands in Override Queue → approve → convoy proceeds → mission report. Then open `/live`: real Hyderabad data, standby state, create a relief request.
