import type { Agent, AgentContext } from '../bus/messageBus.js';
import {
  inflateHazardPolygon,
  rulesClosure,
  rulesDanger,
  stepHysteresis,
  type HysteresisState,
} from '../rules/hazardRules.js';
import type { Answer, DecisionRequest, QuestionSpec } from '../schemas/decision.js';
import type { DangerLevel, Hazard, StormPhase, ZoneState } from '../schemas/domain.js';
import type { AgentEvent } from '../schemas/events.js';
import type { WorldSnapshot } from '../schemas/world.js';
import { newId } from '../utils/id.js';

const SENTINEL_POLICY =
  'Assess flood danger for road corridors in Hyderabad, India. Levels: 0 Normal, 1 Watch (road wet, minor ponding), 2 Warning (>=15 mm/h or rising river; delays), 3 Severe (>=30 mm/h or ratio>=6; avoid), 4 Critical (impassable). IMD 24h: heavy 64.5-115.5, very heavy 115.6-204.4, extremely heavy >204.4 mm.';

const DANGER_CRITERIA = ['Normal', 'Watch', 'Warning', 'Severe', 'Critical'];
const STORM_PHASE_CRITERIA: Record<StormPhase, string> = {
  calm: 'Light or no rain across Hyderabad',
  building: 'Rain intensifying and rising trend',
  peak: 'Heavy cloudburst or peak river surge',
  receding: 'Rain and river levels falling',
};

export class SentinelAgent implements Agent {
  readonly id = 'sentinel' as const;
  readonly name = 'Weather & Hazard Sentinel';

  private lastEvalSimS = -Infinity;
  private readonly hysteresis = new Map<string, HysteresisState>();

  async onEvent(event: AgentEvent, ctx: AgentContext): Promise<void> {
    if (event.type === 'weather.updated') {
      await this.evaluate(ctx.getWorld(), ctx);
    }
  }

  async onTick(world: WorldSnapshot, ctx: AgentContext): Promise<void> {
    const elapsed = world.simTimeS - this.lastEvalSimS;
    let maxRain = 0;
    for (const obs of Object.values(world.weatherObs)) {
      if (obs.rainMmH > maxRain) maxRain = obs.rainMmH;
    }

    const interval = maxRain >= 5 ? 60 : 300;
    if (elapsed >= interval) {
      await this.evaluate(world, ctx);
    }
  }

  private async evaluate(world: WorldSnapshot, ctx: AgentContext): Promise<void> {
    const prevEvalSimS = this.lastEvalSimS;
    this.lastEvalSimS = world.simTimeS;

    ctx.dispatch({
      type: 'update_agent_card',
      card: {
        id: this.id,
        name: this.name,
        status: 'evaluating',
        updatedSim: world.simTimeS,
      },
    });

    const zones = world.zones;
    if (zones.length === 0) {
      ctx.dispatch({
        type: 'update_agent_card',
        card: {
          id: this.id,
          name: this.name,
          status: 'idle',
          lastSummary: 'No zones configured',
          updatedSim: world.simTimeS,
        },
      });
      return;
    }

    const questions: Record<string, QuestionSpec> = {};
    const safeDefaults: Record<string, unknown> = {};
    const ruleBaselines: Record<string, Answer> = {};
    const zoneRulesLevel = new Map<string, DangerLevel>();

    const stateZones = zones.map((zone) => {
      const obs = world.weatherObs[zone.cellId];
      const rainMmH = obs?.rainMmH ?? 0;
      const rainNext3hMm = obs?.rainNext3hMm ?? 0;
      const rain24hMm = obs?.rain24hMm ?? 0;
      const windKph = obs?.windKph ?? 10;
      const rainTrend = obs?.rainTrend ?? 'steady';
      const riverRatio =
        zone.kind === 'river' || zone.kind === 'nala' || zone.kind === 'lake'
          ? (world.riverObs?.dischargeRatio ?? 1)
          : undefined;
      const prevState = world.zoneStates[zone.id];
      const closedNow = prevState?.closure ?? false;

      const rLevel = rulesDanger({
        kind: zone.kind,
        rainMmH,
        rain24hMm,
        dischargeRatio: riverRatio,
      });
      zoneRulesLevel.set(zone.id, rLevel);
      const rClose = rulesClosure(rLevel);

      const dangerQ = `${zone.id}__danger`;
      const closureQ = `${zone.id}__closure`;

      questions[dangerQ] = {
        type: 'score',
        instructions: `Rate flood danger level for ${zone.name} (${zone.kind})`,
        criteria: DANGER_CRITERIA,
      };
      questions[closureQ] = {
        type: 'noul',
        instructions: `Should relief vehicles be barred from ${zone.name} corridor now?`,
      };

      safeDefaults[dangerQ] = rLevel;
      safeDefaults[closureQ] = rLevel >= 2;

      const probs = [0.05, 0.05, 0.05, 0.05, 0.05];
      probs[rLevel] = 0.8;
      ruleBaselines[dangerQ] = {
        type: 'score',
        level: rLevel,
        probs,
        confidence: 0.82,
      };
      ruleBaselines[closureQ] = {
        type: 'noul',
        p: rClose ? 0.82 : 0.18,
        confidence: 0.82,
      };

      return {
        id: zone.id,
        kind: zone.kind,
        rain_mm_h: rainMmH,
        rain_next3h_mm: rainNext3hMm,
        rain_24h_mm: rain24hMm,
        wind_kph: windKph,
        river_ratio: riverRatio ?? 1,
        rain_trend: rainTrend,
        closed_now: closedNow,
      };
    });

    questions.storm_phase = {
      type: 'choice',
      instructions: 'Classify current Hyderabad storm phase',
      criteria: STORM_PHASE_CRITERIA,
    };
    safeDefaults.storm_phase = world.stormPhase;
    ruleBaselines.storm_phase = {
      type: 'choice',
      top: world.stormPhase,
      probs: {
        calm: world.stormPhase === 'calm' ? 0.82 : 0.06,
        building: world.stormPhase === 'building' ? 0.82 : 0.06,
        peak: world.stormPhase === 'peak' ? 0.82 : 0.06,
        receding: world.stormPhase === 'receding' ? 0.82 : 0.06,
      },
      confidence: 0.82,
    };

    const req: DecisionRequest = {
      purpose: 'sentinel',
      state: { policy: SENTINEL_POLICY, zones: stateZones },
      questions,
      safeDefaults,
      rules: () => ruleBaselines,
      sessionId: world.sessionId,
    };

    const result = await ctx.decide(req);

    const stormAns = result.answers.storm_phase;
    if (stormAns?.type === 'choice') {
      const top = stormAns.top;
      if (top === 'calm' || top === 'building' || top === 'peak' || top === 'receding') {
        ctx.dispatch({ type: 'set_storm_phase', stormPhase: top });
      }
    }

    let hazardsChanged = false;
    let activeCount = 0;

    for (const zone of zones) {
      const obs = world.weatherObs[zone.cellId];
      const rLevel = zoneRulesLevel.get(zone.id) ?? 0;
      const dangerAns = result.answers[`${zone.id}__danger`];
      const closureAns = result.answers[`${zone.id}__closure`];

      const rawDanger = dangerAns?.type === 'score' ? Math.round(dangerAns.level) : rLevel;
      const danger = Math.max(0, Math.min(4, rawDanger)) as DangerLevel;
      const closureP = closureAns?.type === 'noul' ? closureAns.p : rLevel >= 2 ? 0.8 : 0.2;

      const prevState = world.zoneStates[zone.id];
      const activeManualHazard = world.hazards.some(
        (h) => h.zoneId === zone.id && h.clearedSim === undefined && h.manual === true,
      );
      if (activeManualHazard) {
        this.hysteresis.set(zone.id, { active: true, belowStreak: 0 });
      } else if (prevState && !prevState.closure && prevState.updatedSim > prevEvalSimS) {
        this.hysteresis.set(zone.id, { active: false, belowStreak: 0 });
      }
      // Activation requires closure p >= 0.70 AND rules level >= 1 (or active manual hazard)
      const shouldActivate = activeManualHazard || (closureP >= 0.7 && rLevel >= 1);
      const prevHyst = this.hysteresis.get(zone.id) ?? { active: false, belowStreak: 0 };
      const nextHyst = stepHysteresis(prevHyst, shouldActivate);
      this.hysteresis.set(zone.id, {
        active: nextHyst.active,
        belowStreak: nextHyst.belowStreak,
      });

      const hasRiverMetric = zone.kind === 'river' || zone.kind === 'nala' || zone.kind === 'lake';
      const nextZoneState: ZoneState = {
        zoneId: zone.id,
        rainMmH: obs?.rainMmH ?? 0,
        rain3hMm: obs?.rainNext3hMm ?? 0,
        rain24hMm: obs?.rain24hMm ?? 0,
        windKph: obs?.windKph ?? 10,
        dischargeRatio: hasRiverMetric ? world.riverObs?.dischargeRatio : undefined,
        danger,
        dangerProbs: dangerAns?.type === 'score' ? dangerAns.probs : undefined,
        closure: nextHyst.active,
        closureP,
        rainTrend: obs?.rainTrend,
        source: result.provider,
        updatedSim: world.simTimeS,
      };
      ctx.dispatch({ type: 'upsert_zone_state', state: nextZoneState });

      if (nextHyst.active) {
        activeCount += 1;
      }

      if (nextHyst.changed) {
        hazardsChanged = true;
        if (nextHyst.active) {
          const hazard: Hazard = {
            id: newId('haz'),
            zoneId: zone.id,
            polygon: inflateHazardPolygon(zone, danger),
            level: danger,
            activatedSim: world.simTimeS,
          };
          ctx.dispatch({ type: 'upsert_hazard', hazard });
          ctx.emit({
            agent: this.id,
            type: 'hazard.activated',
            summary: `Hazard activated at ${zone.name} (L${String(danger)}, closure p=${closureP.toFixed(2)})`,
            payload: { zoneId: zone.id, level: danger, closureP },
            decisionId: result.id,
          });
        } else {
          ctx.dispatch({
            type: 'clear_hazard',
            zoneId: zone.id,
            clearedSim: world.simTimeS,
          });
          ctx.emit({
            agent: this.id,
            type: 'hazard.cleared',
            summary: `Hazard cleared at ${zone.name} after 2-step hysteresis`,
            payload: { zoneId: zone.id },
            decisionId: result.id,
          });
        }
      }
    }

    if (hazardsChanged) {
      ctx.handoff({
        from: this.id,
        to: 'navigator',
        reason: `Corridor hazard status updated (${String(activeCount)} active)`,
      });
    }

    let minConfidence = stormAns?.confidence ?? 0.8;
    for (const ans of Object.values(result.answers)) {
      if (ans.confidence < minConfidence) {
        minConfidence = ans.confidence;
      }
    }
    ctx.dispatch({
      type: 'update_agent_card',
      card: {
        id: this.id,
        name: this.name,
        status: 'idle',
        lastSummary: `Evaluated ${String(zones.length)} zones (${String(activeCount)} active hazards)`,
        lastDecisionId: result.id,
        lastProvider: result.provider,
        lastCached: result.cached,
        lastLatencyMs: result.latencyMs,
        lastConfidence: minConfidence,
        updatedSim: ctx.getWorld().simTimeS,
      },
    });
  }
}
