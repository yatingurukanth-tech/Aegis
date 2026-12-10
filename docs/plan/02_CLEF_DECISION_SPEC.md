# 02 — CLEF DECISION SPEC (core of the project)

## 1. What Clef is ✅

Cloudflare's decision models on Workers AI. You send a `state` (text/JSON, optionally ≤4 images) plus typed `questions`; it returns probabilities, not prose. Types: `noul` (yes/no probability), `choice` (one of N options + distribution + confidence), `score` (ordered rubric, distribution + confidence + weighted level, levels indexed from 0). 1–64 questions per request; ids `[A-Za-z0-9_.-]` ≤100 chars. Model ids: `@cf/cloudflare/clef-flash` (9B, ctx 24,576), `@cf/cloudflare/clef` (27B, ctx 65,536), `@cf/cloudflare/clef-omni` (30B MoE, audio+video). Output tokens are free; input billed. Docs: `developers.cloudflare.com/workers-ai/models/clef-flash/index.md`, `/workers-ai/concepts/decision-models/`. Typed output ≠ correct output: calibrate and gate.

## 2. Model choice

| Tier                                                                                                                                                                                 | Model                                                                           | When                                                                                                              | ≈ neurons per 1.5k-token call |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| 1                                                                                                                                                                                    | `clef-flash`                                                                    | all routine decisions                                                                                             | ~5 (3,455/M tokens)           |
| 2                                                                                                                                                                                    | `clef`                                                                          | escalation of low-confidence questions; **high-stakes** (final go for a vehicle entering corridor with danger ≥2) | ~33 (21,818/M)                |
| 3                                                                                                                                                                                    | `gemini-decision-1` (Google, `POST /v1beta/decisions`, header `x-goog-api-key`) | Cloudflare error/timeout/quota out                                                                                | free tier                     |
| 4                                                                                                                                                                                    | `rules` (deterministic)                                                         | everything failed                                                                                                 | 0                             |
| `clef-omni`: not used (stretch only: voice reports). Free quota 10,000 neurons/day ≈ 1,900 flash calls or ≈300 full-Clef calls (1.5k tokens). Recompute from the response's `usage`. |

## 3. REST contract (probe first — Phase 3 records the real shapes)

```
POST https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/ai/run/@cf/cloudflare/clef-flash
Authorization: Bearer $CLOUDFLARE_API_TOKEN
{"model":"clef-flash","state":{...},"questions":{"id":{"type":"score","instructions":"…","criteria":["L0","L1"]}}}
```

Binding example response keys: `answers.<id>`, `usage`. REST may wrap in `{result:…}`: the client MUST accept both (`body.result ?? body`) and validate with zod; schema mismatch → `ProviderError('schema')` → next tier. Images: `images[]` (PNG/JPEG/WebP, embedded not URLs, max 4, 4 MiB each; read `schema-input.json` for encoding).

## 4. Internal types (packages/core)

```ts
type QuestionSpec =
  | { type: 'noul'; instructions: string }
  | { type: 'choice'; instructions: string; criteria: Record<string, string> }
  | { type: 'score'; instructions: string; criteria: string[] };
type Answer =
  | { type: 'noul'; p: number; confidence: number } // confidence = max(p,1-p)
  | { type: 'choice'; top: string; probs: Record<string, number>; confidence: number }
  | { type: 'score'; level: number; probs: number[]; confidence: number }; // level fractional weighted
interface DecisionRequest {
  purpose: 'sentinel' | 'broker' | 'navigator' | 'commander' | 'field_report';
  state: unknown;
  questions: Record<string, QuestionSpec>;
  safeDefaults: Record<string, unknown>; // fail-safe per question (hold / close)
  rules?: () => Record<string, Answer>; // deterministic baseline
  highStakes?: boolean;
  sessionId?: string;
}
interface DecisionResult {
  id: string;
  provider: 'clef-flash' | 'clef' | 'gemini-decision-1' | 'rules' | 'recorded';
  answers: Record<string, Answer>;
  lowConfidence: string[];
  escalatedFrom?: string[];
  cached: boolean;
  latencyMs: number;
  usage?: { inputTokens?: number; neurons?: number };
}
```

## 5. Engine pipeline `decide(req)`

1. Normalise state (round floats to 1 dp, sort keys, drop timestamps) → `key = sha256(purpose+state+questions)`.
2. Lookup: in-memory LRU (TTL 30 min, shared across sessions) → `data/clef-recorded.json` (label `recorded`).
3. Budget check (`BudgetGovernor`): daily neuron cap (default 8,000 = 80%), per-session cap (400 calls, 20/min). Over → skip to tier 3.
4. Tier ladder: `highStakes ? [clef] : [clef-flash]`. Timeouts: flash 2.5 s, clef 4 s, gemini 3 s; 1 retry on network error only; circuit breaker opens after 3 consecutive failures for 60 s.
5. Normalise → `Answer`s. Compute `lowConfidence` = questions with `confidence < 0.70` (noul: p∈(0.30,0.70)).
6. **Disagreement rule:** for `score` questions with a `rules` baseline, if |level − rulesLevel| ≥ 2 → also low-confidence.
7. Escalate ONLY the low-confidence questions (subset request) to `clef`. Still low → create `OverrideItem` with `safeDefaults`; apply safe default immediately.
8. Any provider failure → next tier (gemini → rules). Result always returns; never throws to agents.
9. Record `DecisionRecord` (provider, latency, probs) → event log → UI inspector. Count usage in governor.
   Fail-safe policy: when uncertain, **hold / close**, never release.

## 6. Question catalogs

**Sentinel** (one request per cycle, ≤12 zones, ≤ 26 questions). State:

```json
{
  "policy": "Assess flood danger for road corridors in Hyderabad, India. Levels: 0 Normal,1 Watch (road wet, minor ponding),2 Warning (>=15 mm/h or rising river; delays),3 Severe (>=30 mm/h or ratio>=6; avoid),4 Critical (impassable). IMD 24h: heavy 64.5-115.5, very heavy 115.6-204.4, extremely heavy >204.4 mm.",
  "zones": [
    {
      "id": "musi-puranapul",
      "kind": "river",
      "rain_mm_h": 42,
      "rain_next3h_mm": 96,
      "rain_24h_mm": 131,
      "wind_kph": 38,
      "river_ratio": 4.2,
      "rain_trend": "rising",
      "closed_now": false
    }
  ]
}
```

Per zone: `<id>__danger` score `["Normal","Watch","Warning","Severe","Critical"]`; `<id>__closure` noul "Should relief vehicles be barred from this corridor now?". Global: `storm_phase` choice `{calm,building,peak,receding}`.
Hazard activation = closure p ≥ 0.70 **and** rules level ≥ 1. Clearing needs 2 consecutive evaluations below (hysteresis).

**Broker** state: `{policy, request:{camp,priority,items}, candidates:[{id:"plan_a",depots,eta_min,fill_pct,hazard_exposure:"none|low|high"}]}` (only feasible candidates; stock math is code). Questions: `plan_choice` choice `{plan_a,plan_b,plan_c,hold_for_clearance}`; `urgency` score `["Routine","Elevated","Urgent","Life-critical"]`.

**Navigator** state: `{policy, vehicle, blocked_zone, trend, candidates:[{id:"detour_1",extra_min,margin_m},…]}`. Questions: `detour_choice` choice `{detour_1,detour_2,hold_in_place,return_to_depot}`; `detour_stays_safe` noul.

**Commander** state: `{policy, pending:[{id,priority,eta,route_max_danger}], fleet_idle}`. Questions: `release` choice `{go,hold,escalate_human}`; `priority__<reqId>` score `["Low","Medium","High","Critical"]` (≤8 requests); `needs_human` noul. Any vehicle entering corridor with danger ≥2 → `highStakes:true` (goes straight to `clef`).

## 7. Deterministic vs Clef (never cross)

Code: stock availability, geometry intersection, ETA, vehicle capacity, polygon inflation, budget, thresholds. Clef: severity judgment, closure judgment, plan preference, detour preference, release go/hold, urgency, escalation need. Clef never mutates state; agents validate its choice against hard constraints (choice must be among feasible options else → hold).

## 8. Hydrogen (text only, never decisions)

`gemini-4-hydrogen` via `@google/genai`, lowest thinking level, JSON schema output `{headline,bullets[≤5],risks[≤3],nextActions[≤3]}` for situation brief and PO rationale. Cache by state hash; ≤20 calls/session; template fallback; render as plain text only.

## 9. Budget governor

Counters: `cf_neurons` (UTC day), `gemini_decisions` (Pacific day), `hydrogen_calls`, `maps_calls`. `neurons = inputTokens/1e6 × rate` (flash 3455, clef 21818) using `usage` if present else chars/4. Expose `/api/budget` + SSE `budget`. UI meter shows remaining %. Persist batched every 30 s to Firestore.

## 10. Evaluation (Phase 39)

`data/eval/sentinel-golden.json`: ≥30 cases (≥12 hand-labelled edge cases with reasons). `npm run eval:clef` prints accuracy within ±1 level, closure precision/recall, confidence vs correctness table. Write honest results (small sample caveat) to `docs/EVAL.md`; tune the 0.70 threshold only from this. `npm run record:clef` runs both scenarios and writes `data/clef-recorded.json` (<300 KB).

## 11. Security/privacy

No PII. Only server-held structured state goes to Clef; user text (relief note ≤280 chars) is stripped of control chars and never placed in `instructions`. Token only in env/Secret Manager; never logged. Cloudflare lists clef-flash as zero data retention ✅.
