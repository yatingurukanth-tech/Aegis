import type { Agent, AgentContext } from '../bus/messageBus.js';
import { pointInPolygon, polylineIntersectsPolygon } from '../geo/polygon.js';
import { decodePolyline } from '../geo/polyline.js';
import type { Answer, DecisionRequest, QuestionSpec } from '../schemas/decision.js';
import type { RoutePlan, Vehicle } from '../schemas/domain.js';
import type { AgentEvent } from '../schemas/events.js';
import type { WorldSnapshot } from '../schemas/world.js';

const NAVIGATOR_POLICY =
  'Evaluate safe detour routes around active flood hazards for relief convoys. Never route through an active hazard polygon.';

export class NavigatorAgent implements Agent {
  readonly id = 'navigator' as const;
  readonly name = 'Safe-Route Navigator';

  private lastHoldingCheckSimS = -Infinity;

  async onEvent(event: AgentEvent, ctx: AgentContext): Promise<void> {
    if (
      event.type === 'hazard.activated' ||
      event.type === 'hazard.cleared' ||
      event.type === 'dispatch.released'
    ) {
      await this.checkFleet(ctx.getWorld(), ctx, event.id, event.type === 'hazard.cleared');
    }
  }

  async onTick(world: WorldSnapshot, ctx: AgentContext): Promise<void> {
    const checkHolding = world.simTimeS - this.lastHoldingCheckSimS >= 30;
    await this.checkFleet(world, ctx, undefined, checkHolding);
  }

  private async checkFleet(
    world: WorldSnapshot,
    ctx: AgentContext,
    parentEventId?: string,
    checkHolding = false,
  ): Promise<void> {
    if (checkHolding) {
      this.lastHoldingCheckSimS = world.simTimeS;
    }

    const activeHazards = world.hazards.filter((h) => h.clearedSim === undefined);
    const routesById = new Map(world.routes.map((r) => [r.id, r]));

    for (const vehicle of world.fleet) {
      if (vehicle.state === 'enroute' && vehicle.routeId !== undefined) {
        const route = routesById.get(vehicle.routeId);
        if (route === undefined) continue;
        const points = decodePolyline(route.polyline);
        const hitZones = activeHazards
          .filter((h) => {
            // Avoid an infinite reroute loop when a detour is actively exiting an enclosing hazard
            if (route.variant === 'detour' && pointInPolygon(vehicle.loc, h.polygon)) {
              return false;
            }
            return polylineIntersectsPolygon(points, h.polygon);
          })
          .map((h) => h.zoneId);

        if (hitZones.length > 0) {
          await this.rerouteVehicle(vehicle, route, hitZones, world, ctx, parentEventId);
        }
      } else if (
        checkHolding &&
        vehicle.state === 'holding' &&
        vehicle.targetCampId !== undefined
      ) {
        await this.tryResumeHoldingVehicle(vehicle, world, ctx, parentEventId);
      }
    }
  }

  private async rerouteVehicle(
    vehicle: Vehicle,
    currentRoute: RoutePlan,
    hitZones: string[],
    world: WorldSnapshot,
    ctx: AgentContext,
    parentEventId?: string,
  ): Promise<void> {
    const camp = world.camps.find((c) => c.id === vehicle.targetCampId);
    if (camp === undefined) return;

    const activeHazards = world.hazards.filter((h) => h.clearedSim === undefined);
    const blockedEvt = ctx.emit({
      agent: this.id,
      type: 'route.blocked',
      summary: `Route ${currentRoute.id} for ${vehicle.id} intersects hazard(s): ${hitZones.join(', ')}`,
      payload: { vehicleId: vehicle.id, routeId: currentRoute.id, hitZones },
      parentId: parentEventId,
    });

    // If vehicle is currently inside an active hazard polygon, prioritize immediate exit
    const insideHazard = activeHazards.some((h) => pointInPolygon(vehicle.loc, h.polygon));

    const { routes: candidates, blocked } = await ctx.routing.findSafeRoute({
      vehicleId: vehicle.id,
      fromId: vehicle.id,
      toId: camp.id,
      fromLoc: vehicle.loc,
      toLoc: camp.loc,
      activeHazards: insideHazard
        ? activeHazards.filter((h) => !pointInPolygon(vehicle.loc, h.polygon))
        : activeHazards,
    });

    const criteria: Record<string, string> = {};
    const detourLabels = new Map<string, RoutePlan>();
    candidates.slice(0, 2).forEach((r, idx) => {
      const key = `detour_${String(idx + 1)}`;
      detourLabels.set(key, r);
      const extraMin = Math.max(0, Math.round((r.durationS - currentRoute.durationS) / 60));
      criteria[key] = `Detour (+${String(extraMin)} min, ${String(r.distanceM)} m)`;
    });
    criteria.hold_in_place = 'Hold vehicle in place until floodwaters recede';

    const firstDetour = candidates[0];
    const defaultChoice = !blocked && firstDetour !== undefined ? 'detour_1' : 'hold_in_place';

    const questions: Record<string, QuestionSpec> = {
      detour_choice: {
        type: 'choice',
        instructions: 'Select safe navigation action for blocked relief vehicle',
        criteria,
      },
      detour_stays_safe: {
        type: 'noul',
        instructions: 'Will the selected detour remain clear of active flood hazards?',
      },
    };

    const ruleProbs: Record<string, number> = {
      hold_in_place: defaultChoice === 'hold_in_place' ? 0.85 : 0.05,
    };
    for (const key of detourLabels.keys()) {
      ruleProbs[key] = key === defaultChoice ? 0.85 : 0.05;
    }

    const req: DecisionRequest = {
      purpose: 'navigator',
      state: {
        policy: NAVIGATOR_POLICY,
        vehicle: vehicle.id,
        blocked_zone: hitZones[0] ?? 'unknown',
        trend: world.stormPhase,
        candidates: Array.from(detourLabels.entries()).map(([id, r]) => ({
          id,
          extra_min: Math.max(0, Math.round((r.durationS - currentRoute.durationS) / 60)),
          margin_m: 300,
        })),
      },
      questions,
      safeDefaults: {
        detour_choice: 'hold_in_place',
        detour_stays_safe: false,
      },
      rules: (): Record<string, Answer> => ({
        detour_choice: {
          type: 'choice',
          top: defaultChoice,
          probs: ruleProbs,
          confidence: 0.85,
        },
        detour_stays_safe: {
          type: 'noul',
          p: defaultChoice === 'detour_1' ? 0.85 : 0.2,
          confidence: 0.85,
        },
      }),
      sessionId: world.sessionId,
    };

    const decision = await ctx.decide(req);
    const latestWorld = ctx.getWorld();
    const latestVehicle = latestWorld.fleet.find((v) => v.id === vehicle.id) ?? vehicle;
    const choiceAns = decision.answers.detour_choice;
    const safeAns = decision.answers.detour_stays_safe;
    const pickedKey = choiceAns?.type === 'choice' ? choiceAns.top : defaultChoice;
    const pickedRoute = detourLabels.get(pickedKey);
    const staysSafe = safeAns?.type === 'noul' ? safeAns.p >= 0.5 : false;

    if (pickedRoute !== undefined && staysSafe) {
      const detourRoute: RoutePlan = {
        ...pickedRoute,
        variant: 'detour',
        reason: `Rerouted around ${hitZones.join(', ')} (${decision.provider})`,
      };
      ctx.dispatch({ type: 'upsert_route', route: detourRoute });
      ctx.dispatch({
        type: 'update_vehicle',
        vehicle: {
          ...latestVehicle,
          routeId: detourRoute.id,
          progressM: 0,
          state: 'enroute',
        },
      });
      ctx.dispatch({
        type: 'patch_kpis',
        patch: { reroutesCount: latestWorld.kpis.reroutesCount + 1 },
      });
      const replannedEvt = ctx.emit({
        agent: this.id,
        type: 'route.replanned',
        summary: `Rerouted ${vehicle.id} around ${hitZones.join(', ')}`,
        payload: { vehicleId: vehicle.id, routeId: detourRoute.id, hitZones },
        parentId: blockedEvt.id,
        decisionId: decision.id,
      });
      ctx.handoff({
        from: this.id,
        to: 'commander',
        reason: `Vehicle ${vehicle.id} rerouted safely`,
        entityId: vehicle.id,
        parentId: replannedEvt.id,
      });
    } else {
      ctx.dispatch({
        type: 'update_vehicle',
        vehicle: { ...latestVehicle, state: 'holding' },
      });
      ctx.emit({
        agent: this.id,
        type: 'vehicle.held',
        summary: `Held ${vehicle.id} (no safe detour around ${hitZones.join(', ')})`,
        payload: { vehicleId: vehicle.id, hitZones },
        parentId: blockedEvt.id,
        decisionId: decision.id,
      });
    }

    ctx.dispatch({
      type: 'update_agent_card',
      card: {
        id: this.id,
        name: this.name,
        status: 'idle',
        lastSummary:
          pickedRoute !== undefined && staysSafe ? `Rerouted ${vehicle.id}` : `Held ${vehicle.id}`,
        lastDecisionId: decision.id,
        lastProvider: decision.provider,
        lastCached: decision.cached,
        lastLatencyMs: decision.latencyMs,
        lastConfidence: choiceAns?.confidence,
        updatedSim: latestWorld.simTimeS,
      },
    });
  }

  private async tryResumeHoldingVehicle(
    vehicle: Vehicle,
    world: WorldSnapshot,
    ctx: AgentContext,
    parentEventId?: string,
  ): Promise<void> {
    // Never bypass a pending human override decision for this vehicle's order
    if (vehicle.orderId !== undefined) {
      const order = world.orders.find((o) => o.id === vehicle.orderId);
      if (
        order !== undefined &&
        world.overrides.some((o) => o.status === 'pending' && o.decisionId === order.decisionId)
      ) {
        return;
      }
    }
    const camp = world.camps.find((c) => c.id === vehicle.targetCampId);
    if (camp === undefined) return;

    const activeHazards = world.hazards.filter((h) => h.clearedSim === undefined);
    const { routes, blocked } = await ctx.routing.findSafeRoute({
      vehicleId: vehicle.id,
      fromId: vehicle.id,
      toId: camp.id,
      fromLoc: vehicle.loc,
      toLoc: camp.loc,
      activeHazards,
    });

    const safeRoute = routes[0];
    if (!blocked && safeRoute !== undefined) {
      ctx.dispatch({ type: 'upsert_route', route: safeRoute });
      ctx.dispatch({
        type: 'update_vehicle',
        vehicle: {
          ...vehicle,
          routeId: safeRoute.id,
          progressM: 0,
          state: 'enroute',
        },
      });
      ctx.emit({
        agent: this.id,
        type: 'vehicle.resumed',
        summary: `Resumed ${vehicle.id} toward ${camp.name} after hazard clearance`,
        payload: { vehicleId: vehicle.id, routeId: safeRoute.id },
        parentId: parentEventId,
      });
    }
  }
}
