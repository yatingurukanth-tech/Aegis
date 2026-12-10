# AEGIS SWARM — Accessibility & UI/UX Audit Report (WCAG 2.2 AA)

| Issue | Screen / Component | Severity | Fix Applied |
| --- | --- | --- | --- |
| Missing top-level `<h1>` heading landmark | `HeaderBar.tsx` | Serious | Converted the `AEGIS SWARM` title from `<span>` to `<h1 style={{ margin: 0, ... }}>` so each route has one semantic `<h1>`. |
| 64-char `State Hash` overflowed into `Tier Ladder` column | `DecisionModal.tsx` | Serious | Added `minWidth: 0`, `overflowWrap: 'anywhere'`, and `wordBreak: 'break-all'` on the `State Hash` `<dd>`. |
| `Event Timeline` caused 88px horizontal overflow & stretched mobile nav tabs at `375×812` | `TimelinePanel.tsx`, `App.tsx`, `tokens.css` | Serious | Added `min-inline-size: 0` / `overflow-x: hidden` on `.app-shell`/`.panel`, hid `<main>` on mobile `timeline` tab, capped `#hazard-zone-select` width, and enabled `flexWrap: 'wrap'` + `overflowWrap: 'anywhere'` on event rows. |
| Small touch targets (`26px`) on mobile viewports | `tokens.css` | Moderate | Increased `.btn-sm` `min-block-size` to `36px` under `@media (max-width: 1080px)`. |
| Error banner and brief loading lacked live announcement / busy state | `App.tsx`, `DispatchBoard.tsx` | Moderate | Added `aria-live="polite"` to the alert banner and `aria-busy={briefLoading}` to **Generate Brief (Gemini)**. |
| Low-contrast muted slate text (`--text-muted`) and `/live` disabled control clutter | `tokens.css`, `HeaderBar.tsx` | Minor | Brightened `--text-muted` (`#a7b5cc`), removed dead `archive-replay` option, and hid demo-only playback controls in `/live`. |
