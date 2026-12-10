import {
  type BriefPort,
  type BudgetSnapshot as CoreBudgetSnapshot,
  type Hazard,
  type LatLng,
  type PurchaseOrder,
  type ReliefRequest,
  type RoutePlan,
  type RoutingPort,
  type SituationBrief,
  type WorldSnapshot,
  newId,
} from '@aegis/core';
import type { BudgetGovernor } from '../budget/index.js';
import type { HydrogenClient, PoRationaleLine } from '../providers/hydrogen.js';
import type { RoutingService } from '../routing/index.js';

/**
 * Adapts `RoutingService` (baked + 6h cache + Google Routes + OSRM + fallback)
 * to `packages/core`'s `RoutingPort` contract.
 */
export function createServerRoutingPort(routing: RoutingService): RoutingPort {
  const toPlan = (
    fromId: string,
    toId: string,
    candidate: {
      polyline: string;
      distanceM: number;
      durationS: number;
      source: RoutePlan['source'];
    },
    variant: RoutePlan['variant'],
    hazardsHit: string[],
    vehicleId?: string,
  ): RoutePlan => {
    const plan: RoutePlan = {
      id: newId('route'),
      fromId,
      toId,
      polyline: candidate.polyline,
      distanceM: candidate.distanceM,
      durationS: candidate.durationS,
      variant,
      source: candidate.source,
      hazardsHit,
    };
    if (vehicleId !== undefined) {
      plan.vehicleId = vehicleId;
    }
    return plan;
  };

  return {
    async getBaselineRoute(fromId: string, toId: string, fromLoc: LatLng, toLoc: LatLng) {
      const candidates = await routing.getCandidates(
        { id: fromId, loc: fromLoc },
        { id: toId, loc: toLoc },
        { variant: 'baseline' },
      );
      const best = candidates[0] ?? {
        polyline: '',
        distanceM: 1000,
        durationS: 120,
        source: 'fallback' as const,
      };
      return toPlan(fromId, toId, best, 'baseline', []);
    },

    async findSafeRoute(params: {
      vehicleId?: string | undefined;
      fromId: string;
      toId: string;
      fromLoc: LatLng;
      toLoc: LatLng;
      activeHazards: readonly Hazard[];
    }) {
      const res = await routing.findSafeRoute(
        { id: params.fromId, loc: params.fromLoc },
        { id: params.toId, loc: params.toLoc },
        params.activeHazards,
        params.vehicleId !== undefined ? { vehicleId: params.vehicleId } : undefined,
      );

      if (!res.ok) {
        return { routes: [], blocked: true };
      }

      const plan = toPlan(
        params.fromId,
        params.toId,
        res.route,
        res.route.variant,
        res.route.hazardsHit,
        params.vehicleId,
      );
      return {
        routes: [plan],
        blocked: res.route.hazardsHit.length > 0,
      };
    },
  };
}

/**
 * Adapts `HydrogenClient` to `packages/core`'s `BriefPort` contract.
 */
export function createServerBriefPort(hydrogen: HydrogenClient, sessionId: string): BriefPort {
  return {
    async generateSituationBrief(world: WorldSnapshot): Promise<SituationBrief> {
      const activeHazards = world.hazards
        .filter((h) => h.clearedSim === undefined)
        .map((h) => {
          const zone = world.zones.find((z) => z.id === h.zoneId);
          const zoneState = world.zoneStates[h.zoneId];
          return {
            zoneId: h.zoneId,
            zoneName: zone?.name ?? h.zoneId,
            level: h.level,
            closure: Boolean(zoneState?.closure),
          };
        });

      const pendingOrders = world.orders.filter(
        (o) => o.status === 'planned' || o.status === 'held',
      ).length;
      const activeDeliveries = world.fleet.filter((v) => v.state === 'enroute').length;
      const pendingOverrides = world.overrides.filter((o) => o.status === 'pending').length;

      const rainValues = Object.values(world.weatherObs).map((w) => w.rainMmH);
      const maxRain = rainValues.length > 0 ? Math.max(...rainValues) : 0;

      const topHazard = [...activeHazards].sort((a, b) => b.level - a.level)[0];
      const topRisk = topHazard
        ? `${topHazard.zoneName} danger L${String(topHazard.level)}${topHazard.closure ? ' (closed)' : ''}`
        : undefined;

      const mins = Math.floor(world.simTimeS / 60);
      const simTimeLabel = `T+${String(mins)}m`;

      const res = await hydrogen.writeBrief(
        {
          mode: world.mode,
          simTimeLabel,
          activeHazards,
          pendingOrders,
          activeDeliveries,
          completedDeliveries: world.kpis.ordersDelivered,
          pendingOverrides,
          topRisk,
          weatherSummary: `Phase ${world.stormPhase}, peak rain ${maxRain.toFixed(1)} mm/h`,
        },
        { sessionId },
      );

      return {
        headline: res.headline,
        bullets: res.bullets,
        risks: res.risks,
        nextActions: res.nextActions,
        generatedSim: world.simTimeS,
        source: res.source === 'cached' ? 'gemini-4-hydrogen' : res.source,
      };
    },

    async generateOrderRationale(params: {
      order: PurchaseOrder;
      request: ReliefRequest;
      provider: string;
      campName?: string;
      hazardExposure?: 'none' | 'low' | 'high';
    }): Promise<string> {
      const lines: PoRationaleLine[] = params.order.lines.map((line) => ({
        depotId: line.depotId,
        item: line.item,
        qty: line.qty,
      }));

      const res = await hydrogen.writePoRationale(
        {
          requestId: params.request.id,
          campName: params.campName ?? params.request.campId,
          priority: params.request.priority,
          lines,
          shortfallCount: Object.keys(params.order.shortfall).length,
          hazardExposure: params.hazardExposure ?? 'none',
          etaMin: Math.max(1, Math.round(params.order.etaMin ?? 15)),
        },
        { sessionId },
      );
      return res.rationale;
    },
  };
}

/**
 * Converts `BudgetGovernor`'s server snapshot into the `@aegis/core` SSE `BudgetSnapshot` shape.
 */
export function toCoreBudgetSnapshot(
  budget: BudgetGovernor,
  sessionId?: string,
): CoreBudgetSnapshot {
  const snap = budget.snapshot(sessionId);
  return {
    cfNeuronsUsed: snap.cfNeuronsUsed,
    cfNeuronsCap: snap.cfNeuronsCap,
    cfRemainingPct: snap.cfNeuronsRemainingPct,
    geminiDecisionsUsed: snap.geminiDecisionsUsed,
    geminiDecisionsCap: snap.geminiDecisionsCap,
    hydrogenCallsUsed: snap.hydrogenCallsUsed,
    hydrogenCallsCap: snap.hydrogenCallsCap,
    mapsCallsUsed: snap.mapsCallsUsed,
    mapsCallsCap: snap.mapsCallsCap,
    sessionDecisionsUsed: snap.session?.decisionsUsed,
    sessionDecisionsCap: snap.session?.decisionsCap,
    updatedAt: snap.updatedAt,
  };
}
