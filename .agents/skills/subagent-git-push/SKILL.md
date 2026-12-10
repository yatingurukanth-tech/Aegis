---
name: subagent-git-push
description: >-
  Commit and push scoped changes from parallel subagents to origin/main rapidly
  without .git/index.lock collisions or cross-agent staging conflicts. Use whenever
  finishing a phase or milestone as a CORE, SERVER, WEB, or OPS agent.
---

# Fast Subagent Git Push Workflow

## When to Use

Run this procedure at the end of every phase or milestone when working in parallel on `main`.

## Steps

1. Confirm your assigned agent role (`core`, `server`, `web`, `ops`, or `all`).
2. Verify all files you modified are strictly inside your owned directories:
   - `core`: `packages/core/`, `data/`
   - `server`: `apps/server/`, `scripts/`
   - `web`: `apps/web/`
   - `ops`: root config files, `docs/`, `.github/`, `.agents/`, `Dockerfile`, `README.md`
3. Run the mutex-locked scoped commit + push command:
   ```bash
   npm run agent:push -- --agent <role> --msg "<type>(<scope>): <phase summary>" --scoped
   ```
   - Omit `--scoped` during serial phases (P1-P5) or join-point phases (P26-P28, P38, P44+).
   - Add `--no-push` only if explicitly working offline; otherwise it pushes directly to `origin/main`.
4. Verify exit code `0` and `[agent-push] Pushed ... to origin/main` in output before reporting phase completion.
