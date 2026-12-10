# AEGIS SWARM — Accessibility & UI/UX Audit Report (WCAG 2.2 AA)

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:5e2ee427522143e4029a92e6546f3e9592d6f14a7d426adf034d2581596e777c -->

| Issue                                                     | Screen / component                           | Severity | Fix documented                                                                                               |
| --------------------------------------------------------- | -------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------ |
| Missing page heading                                      | `HeaderBar.tsx`                              | Serious  | The app title is an `h1`.                                                                                    |
| Long state hashes overflowed their column                 | `DecisionModal.tsx`                          | Serious  | Hashes can wrap inside a constrained column.                                                                 |
| The timeline stretched mobile navigation                  | `TimelinePanel.tsx`, `App.tsx`, `tokens.css` | Serious  | The timeline stays inside focusable main content; inactive mobile panels are hidden and event rows can wrap. |
| Small mobile touch targets                                | `tokens.css`                                 | Moderate | Mobile small buttons have a larger minimum height.                                                           |
| Missing status announcements for errors and loading       | `App.tsx`, `DispatchBoard.tsx`               | Moderate | The error banner announces updates and brief loading exposes busy state.                                     |
| Muted text and disabled live controls reduced clarity     | `tokens.css`, `HeaderBar.tsx`                | Minor    | Muted text was brightened and demo-only controls are hidden in live mode.                                    |
| Map controls were nested in an image role                 | `TacticalSvgMap.tsx`                         | Serious  | The SVG uses a group role and decorative legend glyphs are hidden from assistive technology.                 |
| Confidence bars and timeline tabs lacked ARIA information | `DecisionModal.tsx`, `TimelinePanel.tsx`     | Moderate | Progress bars expose values; timeline tabs expose panels and keyboard navigation.                            |
| Drawer lacked focus management                            | `OverrideDrawer.tsx`                         | Moderate | Focus moves to the close control on open and returns to the prior element on close.                          |

<!-- /coderabbit-ai-generated:v1 -->
