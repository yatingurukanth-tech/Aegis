# AEGIS SWARM — START HERE

Autonomous Emergency Response & Supply Chain Logistics Swarm · Hyderabad · PromptWars × NIAT_KKH

Facts marked ✅ were checked against official docs on 10 Dec 2026. ⚠️ = general knowledge, verify.

## Files (`docs/plan/`, plus `AGENTS.md` at repo root)

| File                        | Purpose                                                                                                       |
| --------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `00_START_HERE.md`          | Verdicts, critique, free-stack audit, how to drive multi-worktree agents                                      |
| `01_PROJECT_BIBLE.md`       | Full architecture, data model, API, UX, security                                                              |
| `02_CLEF_DECISION_SPEC.md`  | Clef integration (the core): models, questions, ladder, budget                                                |
| `03_PHASES_01-25.md`        | **Compressed Phases M1–M7** (Foundation, CORE pure domain & 4 agents, SERVER infra/providers/Decision Engine) |
| `04_PHASES_26-50.md`        | **Compressed Phases M8–M14** (Server integration, WEB UI, Eval, Gate, Cloud Run deploy & submission)          |
| `05_SUBMISSION_PLAYBOOK.md` | Repo rules, LinkedIn post, attempt strategy                                                                   |
| `AGENTS.md`                 | Root rules file Antigravity auto-reads                                                                        |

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
8. **The real risk is time**, not ideas. The 50 micro-phases are compressed into **14 parallel Mega-Phases (M1–M14)** so 4 isolated worktrees + internal subagents finish in ~60–90 minutes.
9. **Pre-written code**: check with organizers whether coding before kickoff is allowed. Do accounts/keys/reading beforehand; code in the window (git timestamps are visible).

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

## Driving Antigravity (Compressed 14-Phase Multi-Worktree Flow)

1. Detached worktrees under `../hackathon-wt/{core,server,web,ops}` (`npm run wt:setup`), single branch `main` only.
2. **M1** (Keys, Bootstrap, Schemas, Skeleton — mostly done/in-flight), then **4 parallel chats** in their worktrees fanning out subagents inside each phase:
   - **CORE:** **M2** (Geo+World+Rules+Bus) → **M3** (Data+Inventory+Motion+Cloudburst) → **M4** (all 4 agents)
   - **SERVER:** **M5** (Infra+Budget+Hydrogen) → **M6** (Open-Meteo+Clef+Gemini+Routing) → **M7** (Decision Engine) → **M8** (SessionManager+Hono+SSE+Security+Firestore)
   - **WEB:** **M9** (Shell+Store+All UI Panels) → **M10** (Live backend wiring+Responsive+A11y)
   - **CORE+SERVER join:** **M11** (Golden eval+Recorded Clef+Cloudburst integration test)
   - **OPS:** **M12** (Docs+CI+Gate+Docker smoke) → **M13** (Cloud Run deploy+Smoke) → **M14** (Attempt 1/2 submission)
3. Each chat pulls peer commits via `npm run wt:sync` and commits/pushes via `npm run agent:push -- --agent <role> --msg "..." --scoped`.
4. Read official docs, not memory: `developers.cloudflare.com/workers-ai/llms.txt`, `aistudio.google.com/llms.txt`.

## Fast Cut Order (if behind at minute 50)

Cut in this order without harming MVP: `archive-replay` → `P45` report export → `P32` SVG sparklines → `P36` Decision modal → `P41` extra perf pass → `P16` Gemini Decision 1 → `P28` Firestore (`MemoryStore` fallback stays green).
