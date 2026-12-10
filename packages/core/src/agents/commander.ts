import type { Agent, AgentContext } from '../bus/messageBus.js';
import { polylineIntersectsPolygon } from '../geo/polygon.js';
import { decodePolyline } from '../geo/polyline.js';
import { commitStock, releaseStock } from '../inventory/ledger.js';
import type {
  Answer,
  DecisionRequest,
  OverrideItem,
  QuestionSpec,
  SituationBrief,
} from '../schemas/decision.js';
import type {
  DangerLevel,
  PurchaseOrder,
  RoutePlan,
  SupplyItems,
  Vehicle,
} from '../schemas/domain.js';
import type { AgentEvent } from '../schemas/events.js';
import type { WorldSnapshot } from '../schemas/world.js';
import { newId } from '../utils/id.js';

const COMMANDER_POLICY =
  'Authorize relief convoy dispatch. Any vehicle entering a corridor with flood danger >= 2 is high-stakes. Hold and escalate to human Commander whenever confidence < 0.70.';

const PRIORITY_CRITERIA = ['Low', 'Medium', 'High', 'Critical'];

function buildTemplateBrief(world: WorldSnapshot): SituationBrief {
  const activeHazards = world.hazards.filter((h) => h.clearedSim === undefined);
  const enroute = world.fleet.filter((v) => v.state === 'enroute').length;
  const holding = world.fleet.filter((v) => v.state === 'holding').length;
  const pendingOverrides = world.overrides.filter((o) => o.status === 'pending').length;

  return {
    headline: `AEGIS SWARM: ${world.stormPhase.toUpperCase()} phase · ${String(activeHazards.length)} active hazards`,
    bullets: [
      `Simulation time: ${String(Math.round(world.simTimeS / 60))} min (${world.mode} mode)`,
      `Orders: ${String(world.orders.length)} planned, ${String(world.kpis.ordersDelivered)} delivered, ${String(world.kpis.splitOrdersCount)} split`,
      `Fleet: ${String(enroute)} enroute, ${String(holding)} holding, ${String(world.kpis.reroutesCount)} reroutes`,
    ],
    risks:
      activeHazards.length > 0
        ? activeHazards.slice(0, 3).map((h) => `Zone ${h.zoneId} at Danger L${String(h.level)}`)
        : ['No active corridor flood closures'],
    nextActions:
      pendingOverrides > 0
        ? [`Resolve ${String(pendingOverrides)} pending human override(s)`]
        : ['Continue autonomous monitoring and convoy dispatch'],
    generatedSim: world.simTimeS,
    source: 'template',
  };
}

export class CommanderAgent implements Agent {
  readonly id = 'commander' as const;
  readonly name = 'Dispatch Commander';

  private readonly dispatchedOrders = new Set<string>();
  private lastBriefSimS = -Infinity;

  async onEvent(event: AgentEvent, ctx: AgentContext): Promise<void> {
    if (event.type === 'order.planned') {
      const orderId = event.payload.orderId;
      if (typeof orderId === 'string') {
        const world = ctx.getWorld();
        const order = world.orders.find((o) => o.id === orderId);
        if (order !== undefined) {
          await this.processOrder(order, world, ctx, event.id);
        }
      }
    } else if (event.type === 'override.resolved') {
      await this.handleOverrideResolved(event, ctx);
    } else if (event.type === 'delivery.completed') {
      await this.maybeGenerateBrief(ctx.getWorld(), ctx, true);
    }
  }

  async onTick(world: WorldSnapshot, ctx: AgentContext): Promise<void> {
    for (const order of world.orders) {
      if (order.status === 'planned' && !this.dispatchedOrders.has(order.id)) {
        await this.processOrder(order, world, ctx);
      }
    }

    if (world.simTimeS - this.lastBriefSimS >= 600 && world.orders.length > 0) {
      await this.maybeGenerateBrief(world, ctx, false);
    }
  }

  private selectVehicleForOrder(order: PurchaseOrder, world: WorldSnapshot): Vehicle | undefined {
    const primaryDepotId = order.lines[0]?.depotId;
    const pool = world.fleet.filter((v) => v.state === 'idle');
    // Recycle delivered vehicles only after all idle fleet capacity is committed
    const candidates = pool.length > 0 ? pool : world.fleet.filter((v) => v.state === 'delivered');
    if (candidates.length === 0) return undefined;

    const orderTotals: SupplyItems = {};
    for (const line of order.lines) {
      orderTotals[line.item] = (orderTotals[line.item] ?? 0) + line.qty;
    }

    const fitsCapacity = (v: Vehicle): boolean =>
      Object.entries(orderTotals).every(
        ([item, qty]) =>
          qty <= 0 ||
          (v.capacity[item as keyof SupplyItems] ?? 0) >= qty ||
          Object.keys(v.capacity).includes(item),
      );

    const scoreVehicle = (v: Vehicle): number => {
      let score = 0;
      if (v.homeDepotId === primaryDepotId) score += 4;
      if (fitsCapacity(v)) score += 2;
      if ((orderTotals.generators ?? 0) > 0 && v.type === 'generator') score += 3;
      if ((orderTotals.med_kits ?? 0) > 0 && v.type === 'medvan') score += 3;
      if ((orderTotals.water_l ?? 0) > 0 && v.type === 'tanker') score += 2;
      return score;
    };

    return [...candidates].sort((a, b) => scoreVehicle(b) - scoreVehicle(a))[0];
  }

  private async processOrder(
    order: PurchaseOrder,
    world: WorldSnapshot,
    ctx: AgentContext,
    parentEventId?: string,
  ): Promise<void> {
    if (this.dispatchedOrders.has(order.id)) return;
    if (order.campId === undefined || order.lines.length === 0) return;

    const camp = world.camps.find((c) => c.id === order.campId);
    const vehicle = this.selectVehicleForOrder(order, world);
    if (camp === undefined || vehicle === undefined) return;

    const depot =
      world.depots.find((d) => d.id === order.lines[0]?.depotId) ??
      world.depots.find((d) => d.id === vehicle.homeDepotId);
    if (depot === undefined) return;

    this.dispatchedOrders.add(order.id);

    ctx.dispatch({
      type: 'update_agent_card',
      card: {
        id: this.id,
        name: this.name,
        status: 'evaluating',
        updatedSim: world.simTimeS,
      },
    });

    const route: RoutePlan = await ctx.routing.getBaselineRoute(
      depot.id,
      camp.id,
      depot.loc,
      camp.loc,
    );
    route.vehicleId = vehicle.id;

    const points = decodePolyline(route.polyline);
    const activeHazards = world.hazards.filter((h) => h.clearedSim === undefined);
    let routeMaxDanger: DangerLevel = 0;

    for (const hz of activeHazards) {
      if (polylineIntersectsPolygon(points, hz.polygon) && hz.level > routeMaxDanger) {
        routeMaxDanger = hz.level;
      }
    }

    // Also check if any zone along the route has elevated danger state (e.g., underpass borderline)
    for (const zone of world.zones) {
      if (polylineIntersectsPolygon(points, zone.polygon)) {
        const zs = world.zoneStates[zone.id];
        if (zs !== undefined && zs.danger > routeMaxDanger) {
          routeMaxDanger = zs.danger;
        }
      }
    }

    const request = world.requests.find((r) => r.id === order.requestId);
    const priorityIdx =
      request?.priority === 'critical'
        ? 3
        : request?.priority === 'high'
          ? 2
          : request?.priority === 'normal'
            ? 1
            : 0;

    const priorityQ = `priority__${order.requestId}`;
    const questions: Record<string, QuestionSpec> = {
      release: {
        type: 'choice',
        instructions: 'Authorize convoy release, hold, or escalate to human commander',
        criteria: {
          go: 'Release vehicle for immediate dispatch',
          hold: 'Hold convoy at depot',
          escalate_human: 'Escalate uncertain dispatch to human override queue',
        },
      },
      [priorityQ]: {
        type: 'score',
        instructions: 'Confirm dispatch priority level',
        criteria: PRIORITY_CRITERIA,
      },
      needs_human: {
        type: 'noul',
        instructions: 'Does this dispatch require human commander override approval?',
      },
    };

    const priorityProbs = [0.05, 0.05, 0.05, 0.05];
    priorityProbs[priorityIdx] = 0.85;

    const highStakes = routeMaxDanger >= 2;
    const req: DecisionRequest = {
      purpose: 'commander',
      highStakes,
      state: {
        policy: COMMANDER_POLICY,
        pending: [
          {
            id: order.requestId,
            priority: request?.priority ?? 'normal',
            eta: order.etaMin ?? Math.round(route.durationS / 60),
            route_max_danger: routeMaxDanger,
          },
        ],
        fleet_idle: world.fleet.filter((v) => v.state === 'idle').length,
      },
      questions,
      safeDefaults: {
        release: 'hold',
        [priorityQ]: Math.max(priorityIdx, 2),
        needs_human: true,
      },
      rules: (): Record<string, Answer> => ({
        release: {
          type: 'choice',
          top: routeMaxDanger >= 3 ? 'escalate_human' : 'go',
          probs: {
            go: routeMaxDanger >= 3 ? 0.1 : 0.85,
            hold: 0.05,
            escalate_human: routeMaxDanger >= 3 ? 0.85 : 0.05,
          },
          confidence: 0.85,
        },
        [priorityQ]: {
          type: 'score',
          level: priorityIdx,
          probs: priorityProbs,
          confidence: 0.85,
        },
        needs_human: {
          type: 'noul',
          p: routeMaxDanger >= 3 ? 0.85 : 0.15,
          confidence: 0.85,
        },
      }),
      sessionId: world.sessionId,
    };

    const decision = await ctx.decide(req);
    const latestWorld = ctx.getWorld();
    const releaseAns = decision.answers.release;
    const needsHumanAns = decision.answers.needs_human;
    const releaseChoice = releaseAns?.type === 'choice' ? releaseAns.top : 'hold';
    const needsHuman =
      decision.lowConfidence.includes('release') ||
      decision.lowConfidence.includes('needs_human') ||
      releaseChoice === 'escalate_human' ||
      (needsHumanAns?.type === 'noul' && needsHumanAns.p >= 0.7);

    if (needsHuman || releaseChoice === 'hold') {
      // Reuse any OverrideItem already created by DecisionEngine/SessionManager for this decision
      const existingOverride = latestWorld.overrides.find((o) => o.decisionId === decision.id);
      const override: OverrideItem = existingOverride ?? {
        id: newId('ovr'),
        decisionId: decision.id,
        questionId: 'release',
        agent: this.id,
        summary: `Confirm dispatch of ${vehicle.id} to ${camp.name} (route danger L${String(routeMaxDanger)})`,
        context: `Order ${order.id} for ${camp.name}; route ${route.id} max danger L${String(routeMaxDanger)}`,
        options: ['approve', 'reject', 'hold'],
        probs: releaseAns?.type === 'choice' ? releaseAns.probs : undefined,
        safeDefault: 'hold',
        status: 'pending',
        createdSim: latestWorld.simTimeS,
      };
      if (existingOverride === undefined) {
        ctx.dispatch({ type: 'upsert_override', item: override });
        ctx.dispatch({
          type: 'patch_kpis',
          patch: { overridesTriggered: latestWorld.kpis.overridesTriggered + 1 },
        });
        ctx.emit({
          agent: this.id,
          type: 'override.requested',
          summary: `Override requested for ${order.id} -> ${camp.name} (safe default: HOLD)`,
          payload: {
            overrideId: override.id,
            orderId: order.id,
            vehicleId: vehicle.id,
            routeId: route.id,
          },
          parentId: parentEventId,
          decisionId: decision.id,
        });
      }
      ctx.dispatch({ type: 'upsert_route', route });
      ctx.dispatch({
        type: 'upsert_order',
        order: { ...order, status: 'held' },
      });
      ctx.dispatch({
        type: 'update_agent_card',
        card: {
          id: this.id,
          name: this.name,
          status: 'waiting_override',
          lastSummary: `Waiting override for ${order.id}`,
          lastDecisionId: decision.id,
          lastProvider: decision.provider,
          lastCached: decision.cached,
          lastLatencyMs: decision.latencyMs,
          lastConfidence: releaseAns?.confidence,
          updatedSim: latestWorld.simTimeS,
        },
      });
      return;
    }

    this.releaseVehicle(
      order,
      vehicle,
      route,
      camp.name,
      latestWorld,
      ctx,
      decision.id,
      parentEventId,
    );

    ctx.dispatch({
      type: 'update_agent_card',
      card: {
        id: this.id,
        name: this.name,
        status: 'idle',
        lastSummary: `Dispatched ${vehicle.id} to ${camp.name}`,
        lastDecisionId: decision.id,
        lastProvider: decision.provider,
        lastCached: decision.cached,
        lastLatencyMs: decision.latencyMs,
        lastConfidence: releaseAns?.confidence,
        updatedSim: ctx.getWorld().simTimeS,
      },
    });
  }

  private releaseVehicle(
    order: PurchaseOrder,
    vehicle: Vehicle,
    route: RoutePlan,
    campName: string,
    world: WorldSnapshot,
    ctx: AgentContext,
    decisionId: string,
    parentEventId?: string,
  ): void {
    const cargo: SupplyItems = {};
    for (const line of order.lines) {
      cargo[line.item] = (cargo[line.item] ?? 0) + line.qty;
    }

    for (const line of order.lines) {
      const depot = ctx.getWorld().depots.find((d) => d.id === line.depotId);
      if (depot !== undefined) {
        ctx.dispatch({
          type: 'update_depot',
          depot: commitStock(depot, { [line.item]: line.qty }),
        });
      }
    }

    ctx.dispatch({ type: 'upsert_route', route });
    ctx.dispatch({
      type: 'update_vehicle',
      vehicle: {
        ...vehicle,
        state: 'enroute',
        routeId: route.id,
        progressM: 0,
        cargo,
        orderId: order.id,
        targetCampId: order.campId,
      },
    });
    ctx.dispatch({
      type: 'upsert_order',
      order: { ...order, status: 'dispatched' },
    });
    ctx.dispatch({
      type: 'update_request_status',
      requestId: order.requestId,
      status: 'dispatched',
    });

    const assignedEvt = ctx.emit({
      agent: this.id,
      type: 'vehicle.assigned',
      summary: `Assigned ${vehicle.id} to ${order.id}`,
      payload: { vehicleId: vehicle.id, orderId: order.id, routeId: route.id },
      parentId: parentEventId,
      decisionId,
    });

    const releaseEvt = ctx.emit({
      agent: this.id,
      type: 'dispatch.released',
      summary: `Released ${vehicle.id} toward ${campName}`,
      payload: { vehicleId: vehicle.id, orderId: order.id, routeId: route.id },
      parentId: assignedEvt.id,
      decisionId,
    });

    ctx.handoff({
      from: this.id,
      to: 'navigator',
      reason: `Monitor ${vehicle.id} on route ${route.id}`,
      entityId: vehicle.id,
      parentId: releaseEvt.id,
    });
  }

  private async handleOverrideResolved(event: AgentEvent, ctx: AgentContext): Promise<void> {
    const overrideId = event.payload.overrideId;
    const resolution = event.payload.resolution;
    if (typeof overrideId !== 'string') return;

    const world = ctx.getWorld();
    const override = world.overrides.find((o) => o.id === overrideId);
    if (override === undefined) return;

    ctx.dispatch({
      type: 'patch_kpis',
      patch: { overridesResolved: world.kpis.overridesResolved + 1 },
    });

    const orderId = event.payload.orderId;
    const order =
      typeof orderId === 'string'
        ? world.orders.find((o) => o.id === orderId)
        : world.orders.find((o) => o.decisionId === override.decisionId);
    if (order === undefined) return;

    if (resolution === 'approved') {
      const camp = world.camps.find((c) => c.id === order.campId);
      const vehicle = this.selectVehicleForOrder(order, world);
      if (camp !== undefined && vehicle !== undefined) {
        const depot =
          world.depots.find((d) => d.id === order.lines[0]?.depotId) ??
          world.depots.find((d) => d.id === vehicle.homeDepotId);
        if (depot !== undefined) {
          const activeHazards = world.hazards.filter((h) => h.clearedSim === undefined);
          const safeRes = await ctx.routing.findSafeRoute({
            vehicleId: vehicle.id,
            fromId: depot.id,
            toId: camp.id,
            fromLoc: depot.loc,
            toLoc: camp.loc,
            activeHazards,
          });
          const route =
            safeRes.routes[0] ??
            (await ctx.routing.getBaselineRoute(depot.id, camp.id, depot.loc, camp.loc));
          route.vehicleId = vehicle.id;
          this.releaseVehicle(
            order,
            vehicle,
            route,
            camp.name,
            ctx.getWorld(),
            ctx,
            override.decisionId,
            event.id,
          );
        }
      } else {
        this.dispatchedOrders.delete(order.id);
      }
    } else if (resolution === 'rejected') {
      for (const line of order.lines) {
        const depot = ctx.getWorld().depots.find((d) => d.id === line.depotId);
        if (depot !== undefined) {
          ctx.dispatch({
            type: 'update_depot',
            depot: releaseStock(depot, { [line.item]: line.qty }),
          });
        }
      }
      ctx.dispatch({
        type: 'upsert_order',
        order: { ...order, status: 'rejected' },
      });
      ctx.dispatch({
        type: 'update_request_status',
        requestId: order.requestId,
        status: 'rejected',
      });
    } else if (resolution === 'held') {
      ctx.dispatch({
        type: 'upsert_order',
        order: { ...order, status: 'held' },
      });
    }

    ctx.dispatch({
      type: 'update_agent_card',
      card: {
        id: this.id,
        name: this.name,
        status: 'idle',
        lastSummary: `Override ${override.id} ${String(resolution)}`,
        updatedSim: ctx.getWorld().simTimeS,
      },
    });
  }

  private async maybeGenerateBrief(
    world: WorldSnapshot,
    ctx: AgentContext,
    force: boolean,
  ): Promise<void> {
    if (!force && world.simTimeS - this.lastBriefSimS < 600) return;
    this.lastBriefSimS = world.simTimeS;

    let brief = buildTemplateBrief(world);
    if (ctx.brief?.generateSituationBrief !== undefined) {
      try {
        brief = await ctx.brief.generateSituationBrief(world);
      } catch {
        // Fallback to template brief
      }
    }

    ctx.dispatch({ type: 'set_brief', brief });
    ctx.emit({
      agent: this.id,
      type: 'brief.generated',
      summary: brief.headline,
      payload: { source: brief.source ?? 'template' },
    });
  }
}
