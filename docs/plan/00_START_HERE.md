# AEGIS SWARM — START HERE

Autonomous Emergency Response & Supply Chain Logistics Swarm · Hyderabad · PromptWars × NIAT_KKH

Facts marked ✅ were checked against official docs on 10 Dec 2026. ⚠️ = general knowledge, verify.

## Files (put all in `docs/plan/`, and `AGENTS.md` at repo root)

| File                                        | Purpose                                                        |
| ------------------------------------------- | -------------------------------------------------------------- |
| `00_START_HERE.md`                          | Verdicts, critique, free-stack audit, how to drive Antigravity |
| `01_PROJECT_BIBLE.md`                       | Full architecture, data model, API, UX, security               |
| `02_CLEF_DECISION_SPEC.md`                  | Clef integration (the core): models, questions, ladder, budget |
| `03_PHASES_01-25.md` / `04_PHASES_26-50.md` | The 50 ordered phases                                          |
| `05_SUBMISSION_PLAYBOOK.md`                 | Repo rules, LinkedIn post, attempt strategy                    |
| `AGENTS.md`                                 | Root rules file Antigravity auto-reads                         |

## Verdicts on your questions

1. **Website?** Yes. React (Vite) + TypeScript front end, Hono (Node) back end, one container on Cloud Run.
2. **Login/signup?** No. A login wall can make a judge or the AI evaluator bounce. Use a Commander/Observer role toggle only. Note "real deployment would add auth" in docs.
3. **Simulation needed?** Yes. A swarm that reacts to floods needs a flood to react to. Demo mode = deterministic scripted storm. Live mode = real Open-Meteo data (usually calm).
4. **Two links?** Yes, from ONE deployment: `/demo` and `/live` (root redirects to `/demo`). You submit one Cloud Run URL; put both deep links in the LinkedIn post and README.
5. **Clef flash vs omni?** `clef-flash` is the default hot path. Full `clef` (27B) is the escalation/high-stakes tier. `clef-omni` is NOT used (adds audio/video only; costs ~4× flash). ✅ prices: flash $0.038/M, omni $0.15/M, clef $0.24/M input tokens.
6. **Jev?** Skip. It needs AI Gateway setup and adds nothing over Clef.
7. **Supabase vs Firebase?** **Firebase (Firestore).** Same GCP project, authenticates with the Cloud Run service account (no keys), counts toward the "Google Services" score. Supabase = another account, another secret, another failure point.
8. **Maps:** Google Maps for map + routes (agreed, OSRM is weak as primary), Open-Meteo for weather + GloFAS river discharge (agreed). Drop WeatherAPI.com entirely (its trial is a time bomb).
9. **Dispatch:** Clef-flash gating + Clef escalation + Gemini 4 Hydrogen for text briefs (Hydrogen is real, `gemini-4-hydrogen` ✅).

## Critique (blunt)

1. **Your spec says Vercel. The briefing requires a Cloud Run URL.** Deploy to Cloud Run only.
2. **100 Maps calls/day will be eaten by judges alone.** Every map load + route call counts. Fix: Leaflet+OSM fallback, routes pre-baked into the repo as JSON, route cache, hard daily cap. Develop with `MAP_PROVIDER=leaflet`.
3. **Don't send deterministic logic to Clef.** Cloudflare's own docs say exact rules belong in code. Stock checks, geometry, ETA = code. Clef = judgment (danger level, which plan, go/hold).
4. **Clef's free quota is 10,000 neurons/day shared by ALL visitors** ✅. Fix: decision cache (demo is deterministic so repeats are free), recorded fixtures, per-session caps, Gemini Decision 1 fallback (free tier 200 RPM / 10k RPD ✅), rules as last resort.
5. **Live mode will look empty.** Fix: telemetry panels, 48h outlook, river discharge ratios, "all clear / standby" state, a labelled readiness drill, and a banner explaining it.
6. **"Fake" demo must be labelled** as a scripted scenario. Never present simulated trucks/inventory as real. Live mode = real weather only; fleet/stock are simulated and say so.
7. **Open-Meteo rate-limits by IP and Cloud Run IPs are shared** ✅ → server-side cache (10 min), never call from the browser.
8. **The real risk is time**, not ideas. The build window is a few hours. Deploy a skeleton in the first 20 minutes; cut lines are in the phase files.
9. **Pre-written code**: check with organizers whether coding before kickoff is allowed. Do accounts/keys/reading beforehand; code in the window (git timestamps are visible).
10. Your PDF says 8 December and today is 10 December: confirm your actual build date/window.

## Free / no-card audit

| Service                                         | Use                          | Card?                                                     | Limit                                                                                                      |
| ----------------------------------------------- | ---------------------------- | --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Antigravity, GitHub (+Actions)                  | build, repo, CI              | No                                                        | free for public repos                                                                                      |
| Cloudflare Workers AI (Clef)                    | decisions                    | Free plan, no card needed as far as pricing page shows ⚠️ | ✅ 10,000 neurons/day, resets 00:00 UTC                                                                    |
| Google AI Studio key                            | Gemini Decision 1 + Hydrogen | No                                                        | ✅ free tier; Decision 1: 200 RPM, 10k RPD. Free tier data may train Google products → synthetic data only |
| Open-Meteo (forecast, flood, archive)           | weather                      | No key                                                    | ✅ <10k/day, 600/min, non-commercial, CC-BY attribution link required                                      |
| Google Maps organizer demo key                  | map/routes                   | not yours                                                 | ~100/day per your brief                                                                                    |
| Firestore                                       | audit log, override queue    | in-project                                                | free daily quota ⚠️ verify in console                                                                      |
| **Cloud Run / Cloud Build / Artifact Registry** | hosting                      | **⚠️ Project must have billing enabled** ✅               | 2M req/month free; ask organizers about credits                                                            |
| Secret Manager                                  | secrets                      | needs billing-enabled project                             | tiny free tier ⚠️                                                                                          |

Cloud Run is the one unavoidable billing item (mandated by the briefing). Mitigate: `--max-instances 2`, budget alert at the lowest amount, use organizer credits if offered.

## Pre-kickoff checklist (no code)

Cloudflare account + Account ID + API token with Workers AI permission · AI Studio key · Maps demo key + which APIs it enables · empty public GitHub repo `aegis-swarm` (only `main`) · GCP project (billing/credits), use Cloud Shell for deploy · Antigravity installed and signed in.

## Driving Antigravity

1. Open Agent Manager → Open Workspace → new folder → `git init -b main`.
2. Copy `AGENTS.md` to repo root, other files to `docs/plan/`.
3. Planning Mode kickoff prompt (paste): _"Read AGENTS.md and docs/plan/00–05. Execute phases in order from 03/04. Phases 1–5 serially. After Phase 5 fan out into three parallel agents: CORE (phases 6–12, then 21–25), SERVER (13–20, 26–28), WEB (29–38 against mock SSE). Each agent owns only its directories. Run tests after every phase, commit to main only, never create remote branches. Stop and report at each Acceptance block."_
4. Read official docs, not memory: `developers.cloudflare.com/workers-ai/llms.txt`, `aistudio.google.com/llms.txt`.

## Time plan (% of build window) and cut lines

0–10% P1–5 (deployed skeleton) · 10–55% parallel tracks · 55–75% integration/hardening · 75–80% **Attempt 1** · 80–95% fix weakest · 95% Attempt 2 only if clearly better.
**MVP must-haves:** P1–15, 17, 20–27, 29–31, 33–35, 38, 44, 46–49.
**Cut first:** 45, 32, 41, 36, 16, 40-replay-scenario, 28.
