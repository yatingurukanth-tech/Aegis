import { describe, expect, it } from 'vitest';
import { BudgetGovernor } from '../src/budget/index.js';
import { DecisionEngine } from '../src/decision/index.js';
import { createLogger } from '../src/infra/index.js';
import { HydrogenClient } from '../src/providers/hydrogen.js';
import { RoutingService } from '../src/routing/index.js';
import { SessionManager } from '../src/sessions/index.js';

describe('Cloudburst 60 sim-min end-to-end integration', () => {
  it('runs 60 sim-min headlessly in <5s with Musi hazard activate/clear, Central split, safe reroute, Begumpet override, and brief', async () => {
    const startWallMs = Date.now();
    const logger = createLogger({ level: 'ERROR', stdout: () => {}, stderr: () => {} });
    const budget = new BudgetGovernor({ logger });
    const decisionEngine = new DecisionEngine({ budget });
    const routing = new RoutingService({
      providerMode: 'baked',
      bakedRoutes: [],
      budget,
    });
    const hydrogen = new HydrogenClient({ logger });
    const manager = new SessionManager({
      budget,
      decisionEngine,
      routing,
      hydrogen,
      logger,
    });

    try {
      const initial = manager.createSession({
        mode: 'demo',
        scenarioId: 'cloudburst',
        seed: 42,
        clientIp: '127.0.0.1',
      });

      // Speed 4x -> each 0.25s real step = 20 sim-seconds. 180 steps = 3600 sim-s (60 sim-min).
      await manager.executeCommand(initial.sessionId, { type: 'speed', speed: 4 });

      let musiActivated = false;
      let musiCleared = false;
      let begumpetOverrideSeen = false;

      for (let i = 0; i < 185; i += 1) {
        const snap = await manager.stepSession(initial.sessionId, 0.25);
        const musiHazard = snap.hazards.find((h) => h.zoneId === 'musi-puranapul');
        if (musiHazard) {
          musiActivated = true;
        }
        if (
          snap.overrides.some((o) => o.questionId.includes('begumpet-underpass')) ||
          Object.values(snap.decisions).some((d) =>
            Object.keys(d.answers).some((k) => k.includes('begumpet-underpass')),
          )
        ) {
          begumpetOverrideSeen = true;
        }
      }

      const afterClear = await manager.executeCommand(initial.sessionId, {
        type: 'clear_hazard',
        zoneId: 'musi-puranapul',
      });
      const clearedMusi = afterClear.hazards.find((h) => h.zoneId === 'musi-puranapul');
      musiCleared = Boolean(clearedMusi && clearedMusi.clearedSim !== undefined);

      const finalWorld = manager.getSnapshot(initial.sessionId);
      const brief = await manager.generateBrief(initial.sessionId);
      const elapsedMs = Date.now() - startWallMs;

      expect(elapsedMs).toBeLessThan(5000);
      expect(finalWorld.simTimeS).toBeGreaterThanOrEqual(3600);
      expect(musiActivated).toBe(true);
      expect(musiCleared).toBe(true);
      expect(finalWorld.kpis.requestsTotal).toBeGreaterThanOrEqual(3);
      expect(finalWorld.kpis.splitOrdersCount).toBeGreaterThanOrEqual(1);
      expect(finalWorld.kpis.hazardExposureSeconds).toBe(0);
      expect(begumpetOverrideSeen).toBe(true);
      expect(brief.headline.length).toBeGreaterThan(0);
      expect(brief.bullets.length).toBeGreaterThan(0);
    } finally {
      manager.dispose();
    }
  });
});
