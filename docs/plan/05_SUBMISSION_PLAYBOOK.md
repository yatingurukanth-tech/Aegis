# 05 — SUBMISSION PLAYBOOK (PromptWars × NIAT_KKH)

## 1. The 3 Mandatory Submission Links

One missing or malformed link invalidates the entry. Verify all 3 in an incognito window before clicking Submit:

| #   | Field                 | Exact Format Required                       | Verification                                                                                                         |
| --- | --------------------- | ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| 1   | **GitHub Repository** | `https://github.com/<user>/aegis-swarm.git` | Must be **Public**, **1 branch only (`main`)**, **under 10 MB**, and **end in `.git`**                               |
| 2   | **Cloud Run URL**     | `https://aegis-swarm-<hash>-el.a.run.app`   | Publicly accessible, returns 200 on `/`, `/demo`, `/live`, `/healthz`. Kept live until winners are announced.        |
| 3   | **LinkedIn Post**     | Public post URL                             | Explicitly ties AEGIS SWARM to the _Autonomous Emergency Response & Supply Chain Logistics Swarm_ problem statement. |

---

## 2. Pre-Submission Automated Check (`scripts/verify-submission.sh`)

Run this before **both** Attempt 1 and Attempt 2:

1. **Single branch check:** `git branch -r` contains only `origin/main` (delete any stray remote branches immediately).
2. **Size check:** `git count-objects -vH` + tracked files strictly `< 10 MB` (target `< 5 MB`).
3. **Secret scan:** zero matches for `AIza`, `Bearer `, `.env`, or raw Cloudflare/Gemini tokens.
4. **Live URL check:** `curl -sf <CLOUD_RUN_URL>/healthz` returns `200 OK`.
5. **Test suite:** `npm run typecheck && npm run lint && npm test` passes 100%.

---

## 3. LinkedIn Post Template (Ready to Customize)

> 🚨 Built **AEGIS SWARM** for **PromptWars × NIAT_KKH** — tackling the _Autonomous Emergency Response & Supply Chain Logistics Swarm_ challenge.
>
> **The Problem:** During flash floods and severe supply disruptions, static logistics break down—roads flood faster than dispatchers can react, depots run dry, and human operators get overwhelmed by low-confidence edge cases.
>
> **How AEGIS SWARM Solves It:**
> Four specialized AI agents collaborate in real time over an event-sourced mission control platform:
>
> 1. **Weather & Hazard Sentinel** — Monitors live Hyderabad rainfall & Musi River discharge (Open-Meteo / GloFAS) and scores corridor danger.
> 2. **Supply & Inventory Broker** — Runs deterministic multi-depot stock checks and autonomously negotiates split orders when a hub runs short.
> 3. **Safe-Route Navigator** — Detects route-to-flood-polygon intersections and dynamically reroutes relief convoys around active hazards.
> 4. **Dispatch Commander** — Orchestrates handoffs, generates executive situation briefs, and escalates any uncertain decision (`confidence < 0.70`) to a **Human Override Queue** with fail-safe holds.
>
> **Built With:**
>
> - **Cloudflare Workers AI (`clef-flash` + `clef`)** for fast, calibrated probabilistic decision-making (`score`, `choice`, `noul`) with automatic tier escalation
> - **Google Cloud Run**, **Google Maps / Routes API**, **Gemini 4 Hydrogen**, **Gemini Decision 1**, **Firebase Firestore**, & **Secret Manager**
> - **TypeScript**, **React**, **Hono**, **Vitest**, & **Open-Meteo**
>
> 🔗 **Try it live:**
> • Scripted Hyderabad Monsoon Flood Demo: `<CLOUD_RUN_URL>/demo`
> • Live Real-Time Hyderabad Telemetry: `<CLOUD_RUN_URL>/live`
> • Code: `https://github.com/<user>/aegis-swarm`
>
> #PromptWars #NIAT_KKH #GoogleForDevelopers #AI #MultiAgentSystems #CloudRun #CloudflareAI

---

## 4. Two-Attempt Strategy (CRITICAL RULE: Latest Score Counts)

- **Attempt 1 (at ~75–80% of build window):** Submit as soon as all MVP phases pass and Cloud Run is live.
- **Triage the 7-Parameter Feedback:**
  - _Code Quality:_ Check for any `any` types, large functions, or missing JSDoc on core exports.
  - _Security:_ Check CSP headers, Zod validation on every route, and rate-limiter tests.
  - _Efficiency:_ Check cache hit tests and Docker image/bundle size.
  - _Testing:_ Add targeted unit/integration tests for any untested module.
  - _Accessibility:_ Fix any missing `aria-label`, contrast ratio, or semantic table/landmark.
  - _Alignment:_ Ensure README and UI clearly highlight all 4 agents + autonomous order/reroute/escalation flow.
  - _Google Services:_ Confirm Firestore, Cloud Run, Maps/Routes, Gemini, and Secret Manager are clearly wired and documented.
- **Attempt 2 Rule:** **Never** rush Attempt 2. If Attempt 1 is already strong (e.g., 85+) and you only have minor risky refactors left, **stop and keep Attempt 1**. Only submit Attempt 2 after fixing concrete feedback items and passing `npm test` + live Cloud Run smoke tests.
