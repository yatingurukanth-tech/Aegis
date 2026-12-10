# AEGIS SWARM — API Facts & Probe Report (`docs/API_FACTS.md`)

**Probe run timestamp:** `2026-12-10T07:11:20Z`  
**Runner:** `npx tsx scripts/probe/run-all.ts` (`totalCallsMade: 4`, `maxCalls: 6`)  
**Environment check:** `.env` not present; `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `GEMINI_API_KEY`, and `MAPS_API_KEY` were unset in the current environment (`false`).

---

## 1. Live Probe Status

| Provider                      | Endpoint                                                         | Status               | HTTP / Latency    | Fixture Saved                                       | Notes                                                                                     |
| ----------------------------- | ---------------------------------------------------------------- | -------------------- | ----------------- | --------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| **Open-Meteo Forecast**       | `GET https://api.open-meteo.com/v1/forecast`                     | **Probed Live (OK)** | `200` / `691 ms`  | `packages/core/test/fixtures/openmeteo-sample.json` | 4 Hyderabad cells (`north`, `centre`, `west`, `east`) in single multi-point call          |
| **Open-Meteo Flood (GloFAS)** | `GET https://flood-api.open-meteo.com/v1/flood`                  | **Probed Live (OK)** | `200` / `735 ms`  | `packages/core/test/fixtures/openmeteo-sample.json` | Musi-adjacent points; 60d past + 7d forecast `river_discharge` (`m³/s`)                   |
| **Open-Meteo Archive (ERA5)** | `GET https://archive-api.open-meteo.com/v1/archive`              | **Probed Live (OK)** | `200` / `635 ms`  | `packages/core/test/fixtures/openmeteo-sample.json` | Oct 13–14, 2020 Hyderabad precipitation sample                                            |
| **OSRM Public Demo**          | `GET https://router.project-osrm.org/route/v1/driving/...`       | **Probed Live (OK)** | `200` / `1261 ms` | `packages/core/test/fixtures/maps-sample.json`      | Returned 2 alternative routes (`14.1 km`, `16.0 km`) + precision-5 polylines              |
| **Cloudflare Clef Flash**     | `POST .../ai/run/@cf/cloudflare/clef-flash`                      | **Skipped (No Key)** | —                 | Pending local `.env`                                | Script ready in `scripts/probe/probe-clef.ts`; contract verified against Cloudflare docs  |
| **Cloudflare Clef (27B)**     | `POST .../ai/run/@cf/cloudflare/clef`                            | **Skipped (No Key)** | —                 | Pending local `.env`                                | Script ready in `scripts/probe/probe-clef.ts`; contract verified against Cloudflare docs  |
| **Gemini Decision 1**         | `POST .../v1beta/decisions`                                      | **Skipped (No Key)** | —                 | Pending local `.env`                                | Script ready in `scripts/probe/probe-gemini.ts`; contract verified against Google AI docs |
| **Gemini 4 Hydrogen**         | `POST .../v1beta/interactions`                                   | **Skipped (No Key)** | —                 | Pending local `.env`                                | Script ready in `scripts/probe/probe-gemini.ts`; contract verified against Google AI docs |
| **Google Routes v2**          | `POST https://routes.googleapis.com/directions/v2:computeRoutes` | **Skipped (No Key)** | —                 | Pending local `.env`                                | Script ready in `scripts/probe/probe-maps.ts`; contract verified against Google Maps docs |

**Sanitized fixtures total size:** `15,031 bytes` (`openmeteo-sample.json`: `10,767 bytes`, `maps-sample.json`: `4,264 bytes` — `~14.7 KB`, strictly under the `50 KB` limit).  
**Secret hygiene:** `node scripts/check-secrets.mjs` scans all fixtures; `sanitizeResponse()` strips authorization headers, API keys, and echoed env values before disk write.

---

## 2. Cloudflare Workers AI — Clef (`clef-flash` / `clef`)

_Status: Official docs verified (`developers.cloudflare.com/workers-ai/models/clef-flash/`); live keyed probe pending local `.env` credentials (`CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`)._

### Request Contract

```http
POST https://api.cloudflare.com/client/v4/accounts/{CLOUDFLARE_ACCOUNT_ID}/ai/run/@cf/cloudflare/clef-flash
Authorization: Bearer {CLOUDFLARE_API_TOKEN}
Content-Type: application/json
```

Model IDs:

- Tier 1 (routine): `@cf/cloudflare/clef-flash` (9B, 24,576 ctx; ~3,455 neurons/1M input tokens)
- Tier 2 (escalation / `highStakes`): `@cf/cloudflare/clef` (27B, 65,536 ctx; ~21,818 neurons/1M input tokens)

Request body:

```json
{
  "model": "clef-flash",
  "state": { "policy": "...", "zones": [] },
  "questions": {
    "musi_puranapul__danger": {
      "type": "score",
      "instructions": "Assess flood danger level...",
      "criteria": ["Normal", "Watch", "Warning", "Severe", "Critical"]
    },
    "musi_puranapul__closure": {
      "type": "noul",
      "instructions": "Should relief vehicles be barred from this corridor now?"
    },
    "storm_phase": {
      "type": "choice",
      "instructions": "Classify the overall storm phase.",
      "criteria": {
        "calm": "Minimal rainfall",
        "building": "Increasing rainfall",
        "peak": "Severe/critical intensity",
        "receding": "Dropping after peak"
      }
    }
  }
}
```

### Response Envelope & Client Normalization Rules

1. **REST `result` wrapper vs bare response:**  
   Cloudflare REST `/ai/run` typically wraps payloads as `{ "result": { ... }, "success": true, "errors": [], "messages": [] }`, whereas Workers AI bindings return the inner object directly.  
   **Client invariant:** Always unwrap with `const payload = body.result ?? body;` before Zod validation.
2. **Per-question answer shapes under `payload.answers.<id>`:**
   - `noul`: `{ type: "noul", noul: number, confidence?: number }` — normalize `p = clamp(noul, 0, 1)` and `confidence = answer.confidence ?? Math.max(p, 1 - p)`.
   - `choice`: `{ type: "choice", choice: string, probabilities: Record<string, number>, confidence: number }` — validate `choice` against feasible options.
   - `score`: `{ type: "score", score: number | string, probabilities?: number[] | Record<string, number>, confidence: number }` — compute weighted fractional level `0..(criteria.length - 1)` from `probabilities` when numeric array/map is provided, falling back to `score`.
3. **Usage fields (`payload.usage`):**  
   Clef bills input tokens only (`output` tokens are free). Extract `usage.prompt_tokens` / `usage.input_tokens` / `usage.total_input_tokens` if returned; fall back to `Math.ceil(JSON.stringify(requestBody).length / 4)` for `BudgetGovernor` neuron accounting.
4. **Error shapes:**
   - `401` / `403`: Cloudflare REST `{ success: false, errors: [{ code, message }] }` → `ProviderError('auth')` (non-retryable; immediately fail over to Tier 3 Gemini Decision 1).
   - `429` / `5xx`: retry once on transient network/5xx/429 (or trip circuit breaker after 3 consecutive failures for 60 s) → fail over to Gemini Decision 1 / rules.
   - Schema mismatch: `ProviderError('schema')` → fail over to next tier.

---

## 3. Google Gemini Decision 1 (`gemini-decision-1`)

_Status: Official docs verified (`POST /v1beta/decisions`); live keyed probe pending `GEMINI_API_KEY`._

### Request Contract

```http
POST https://generativelanguage.googleapis.com/v1beta/decisions
x-goog-api-key: {GEMINI_API_KEY}
Content-Type: application/json
```

Request body:

```json
{
  "model": "gemini-decision-1",
  "input": "{...serialized state string or multimodal parts...}",
  "questions": {
    "musi_puranapul__danger": {
      "type": "score",
      "instructions": "...",
      "criteria": ["Normal", "Watch", "Warning", "Severe", "Critical"]
    },
    "musi_puranapul__closure": {
      "type": "noul",
      "instructions": "..."
    },
    "storm_phase": {
      "type": "choice",
      "instructions": "...",
      "criteria": { "calm": "...", "building": "...", "peak": "...", "receding": "..." }
    }
  }
}
```

### Response Envelope & Keys

```json
{
  "answers": {
    "musi_puranapul__closure": {
      "type": "noul",
      "noul": 0.91,
      "confidence": 0.91
    },
    "storm_phase": {
      "type": "choice",
      "choice": "peak",
      "probabilities": { "calm": 0.01, "building": 0.08, "peak": 0.89, "receding": 0.02 },
      "confidence": 0.89
    },
    "musi_puranapul__danger": {
      "type": "score",
      "score": "level_3",
      "probabilities": {
        "level_0": 0.01,
        "level_1": 0.04,
        "level_2": 0.15,
        "level_3": 0.72,
        "level_4": 0.08
      },
      "legend": {
        "level_0": "Normal",
        "level_1": "Watch",
        "level_2": "Warning",
        "level_3": "Severe",
        "level_4": "Critical"
      },
      "confidence": 0.72
    }
  },
  "usageMetadata": {
    "promptTokenCount": 140,
    "candidatesTokenCount": 0,
    "totalTokenCount": 140
  }
}
```

**Client normalization notes (P16):**

- `noul` values are documented in `[0.01, 0.99]`; client should still clamp to `[0.01, 0.99]` for safety.
- `score` may return numeric weighted score OR level key (`"level_3"`) + `probabilities` map/array + optional `legend`; normalize both cleanly to a fractional `0..N-1` `level` and `number[]` probability vector.
- Accept both `usageMetadata` (`promptTokenCount`) and `usage` (`total_input_tokens`) when extracting token counts. Zero output tokens are billed (`candidatesTokenCount === 0`).
- **Error shape:** Standard Google API JSON `{ error: { code, message, status } }` (`400`/`401`/`403`/`429`/`5xx`).

---

## 4. Google Gemini 4 Hydrogen (`gemini-4-hydrogen`)

_Status: Official docs verified (`POST /v1beta/interactions`); live keyed probe pending `GEMINI_API_KEY`. Used ONLY for text generation (Situation Brief & PO rationale), never for decisions._

### Request Contract

```http
POST https://generativelanguage.googleapis.com/v1beta/interactions
x-goog-api-key: {GEMINI_API_KEY}
Content-Type: application/json
```

Request body:

```json
{
  "model": "gemini-4-hydrogen",
  "input": "...",
  "generation_config": {
    "thinking_level": "low"
  },
  "response_format": {
    "type": "text",
    "mime_type": "application/json",
    "schema": {
      "type": "object",
      "properties": {
        "headline": { "type": "string" },
        "bullets": { "type": "array", "items": { "type": "string" } },
        "risks": { "type": "array", "items": { "type": "string" } },
        "nextActions": { "type": "array", "items": { "type": "string" } }
      },
      "required": ["headline", "bullets", "risks", "nextActions"]
    }
  }
}
```

### Response Envelope & Keys

- Top-level fields: `id`, `object: "interaction"`, `model`, `status: "completed"`, `outputs`, `usage`.
- Extract structured JSON text from `outputs.find(o => o.type === 'text')?.text` (or `steps` `model_output` fallback) and parse + validate via Zod.
- `usage` provides `total_input_tokens`, `total_output_tokens`, `total_thought_tokens`, `total_tokens`.
- Sampling parameters (`temperature`, `top_k`, `top_p`) are ignored by Hydrogen; control latency/cost via `generation_config.thinking_level: "low"` (or `"minimal"` if supported; fallback to template text on error or >20 calls/session).

---

## 5. Open-Meteo (Forecast, Flood, Archive)

_Status: **LIVE PROBED (200 OK)** on all 3 endpoints. Sample stored in `packages/core/test/fixtures/openmeteo-sample.json`._

### Observed Response Characteristics

1. **Multi-point array vs single-point object:**
   - **Forecast** (`latitude=17.48,17.385,17.42,17.4&longitude=78.46,78.4867,78.35,78.56`) returned a **JSON array of 4 objects** (index `0` omits `location_id`; indices `1..3` include `location_id: 1..3`).
   - **Flood** (`latitude=17.369,17.3805&longitude=78.47,78.4985`) returned a **JSON array of 2 objects**.
   - **Archive** (`latitude=17.385&longitude=78.4867`) returned a **single JSON object** (not wrapped in an array!).
   - **Client invariant (P14):** Always normalize response with `Array.isArray(raw) ? raw : [raw]`.
2. **Forecast fields observed (`200`, `691 ms`):**
   - `timezone: "Asia/Kolkata"`, `utc_offset_seconds: 19800`
   - `current`: `{ time, interval: 900, precipitation, wind_speed_10m, wind_gusts_10m }`
   - `hourly`: 72 entries (`past_days=1` + `forecast_days=2`) for `time[]`, `precipitation[]`, `precipitation_probability[]`, `wind_speed_10m[]`.
3. **Flood (GloFAS) fields observed (`200`, `735 ms`):**
   - `daily`: 67 entries (`past_days=60` + `forecast_days=7`) for `time[]`, `river_discharge[]` (`m³/s`).
   - **Grid snapping finding:** Both `musi-puranapul (17.369, 78.47)` and `musi-chaderghat (17.3805, 78.4985)` snapped to the same 5 km GloFAS cell `(17.375, 78.475006)` with identical discharge series (`6.10`–`9.91 m³/s`). Distinct upstream/downstream flood readings require spacing points by `>= 0.08°–0.1°` (per Bible §13).
4. **Archive (ERA5) fields observed (`200`, `635 ms`):**
   - `hourly`: 48 entries for `2020-10-13`..`2020-10-14`, `precipitation` (`mm`, non-zero values `0.6`–`4.7 mm/h` verified).
5. **Caching & attribution:**
   - Forecast cache `10 min`, Flood cache `60 min`, SWR stale window `<= 6 h` with single-flight dedupe (`stale: true` badge on failure).
   - Required UI attribution: `"Weather data by Open-Meteo.com"` (CC-BY 4.0).

---

## 6. Routing & Maps (Google Routes v2 / OSRM)

_Status: OSRM **LIVE PROBED (200 OK)**; Google Routes v2 contract verified against docs (pending `MAPS_API_KEY`)._

### Google Routes API v2 (`computeRoutes`)

```http
POST https://routes.googleapis.com/directions/v2:computeRoutes
Content-Type: application/json
X-Goog-Api-Key: {MAPS_API_KEY}
X-Goog-FieldMask: routes.duration,routes.distanceMeters,routes.polyline.encodedPolyline,routes.routeLabels
```

- Request uses `{ origin: { location: { latLng: { latitude, longitude } } }, destination: ..., travelMode: "DRIVE", routingPreference: "TRAFFIC_AWARE", computeAlternativeRoutes: true }`.
- Response returns `{ routes: [{ distanceMeters: number, duration: "123s", polyline: { encodedPolyline: string }, routeLabels?: string[] }] }`. Note `duration` is a protobuf Duration string (`"<seconds>s"`) requiring integer/float parsing.
- Legacy Directions / Geocoding APIs are **not** required for routing when `routes.googleapis.com/directions/v2:computeRoutes` is enabled; Maps JS browser rendering key (`MAPS_API_KEY`) must be checked in browser once the demo key is configured in `.env`.

### OSRM Public Demo Observed (`200`, `1261 ms`)

```http
GET https://router.project-osrm.org/route/v1/driving/{lng1},{lat1};{lng2},{lat2}?alternatives=true&overview=full&geometries=polyline
```

- **Coordinate order warning:** OSRM takes `longitude,latitude` (inverse of `lat,lng`).
- Observed live response for `dep-central-bolarum` → `camp-mehdipatnam`:
  - `code: "Ok"`
  - `routes`: 2 routes (`duration: 1123.5`, `distance: 14099.2` and `duration: 1242.4`, `distance: 15987.6`) with precision-5 encoded polyline in `route.geometry`.
  - Suitable as a zero-key emergency fallback, **not** as primary under Cloud Run load (~1 req/s shared demo limit).

### `ROUTING_PROVIDER` Decision

Set default routing strategy to **`auto` (prioritized chain)** with strict quota protection:

1. **`data/baked-routes.json`** (zero API calls; checked first for all seeded depot↔camp pairs).
2. **6-hour `(origin, dest, variant)` in-memory cache**.
3. **Google Routes API v2 (`computeRoutes`)** when `MAPS_API_KEY` is present and daily `ROUTES_DAILY_CAP` (`40`) is not exceeded.
4. **OSRM (`router.project-osrm.org`)** emergency fallback when Google Routes is unavailable, unkeyed, or over daily cap.
5. **Last baked baseline route** if all remote providers fail.

Frontend map provider (`MAP_PROVIDER`) remains `leaflet` (selecting the interactive SVG Tactical Vector Map) during local dev/CI and `auto` in production (rendering Google Maps JS with live hazard/route/fleet overlays when `MAPS_API_KEY` is served via `/api/config` and `MAP_PROVIDER !== 'leaflet'`).
