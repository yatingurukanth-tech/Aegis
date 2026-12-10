import { destinationPoint, bearingDeg, haversineM } from '../geo/distance.js';
import { polylineIntersectsPolygon } from '../geo/polygon.js';
import { decodePolyline, encodePolyline, polylineLengthM } from '../geo/polyline.js';
import type { DecisionRequest, DecisionResult, SituationBrief } from '../schemas/decision.js';
import type { Hazard, PurchaseOrder, ReliefRequest, RoutePlan } from '../schemas/domain.js';
import type { AgentEvent, AgentId, AgentRoleId, HandoffPayload } from '../schemas/events.js';
import type { LatLng } from '../schemas/geo.js';
import type { WorldSnapshot } from '../schemas/world.js';
import { newId } from '../utils/id.js';
import type { WorldAction } from '../world/worldState.js';

export interface DecisionEnginePort {
  decide(req: DecisionRequest): Promise<DecisionResult>;
}

export interface RoutingPort {
  getBaselineRoute(
    fromId: string,
    toId: string,
    fromLoc: LatLng,
    toLoc: LatLng,
  ): Promise<RoutePlan>;
  findSafeRoute(params: {
    vehicleId?: string | undefined;
    fromId: string;
    toId: string;
    fromLoc: LatLng;
    toLoc: LatLng;
    activeHazards: readonly Hazard[];
  }): Promise<{ routes: RoutePlan[]; blocked: boolean }>;
}

export interface BriefPort {
  generateSituationBrief?(world: WorldSnapshot): Promise<SituationBrief>;
  generateOrderRationale?(params: {
    order: PurchaseOrder;
    request: ReliefRequest;
    provider: string;
    campName?: string;
    hazardExposure?: 'none' | 'low' | 'high';
  }): Promise<string>;
}

export interface EmitEventInput {
  agent: AgentId;
  type: AgentEvent['type'];
  summary: string;
  payload: Record<string, unknown>;
  parentId?: string | undefined;
  decisionId?: string | undefined;
  simTime?: number | undefined;
}

export interface AgentContext {
  getWorld(): WorldSnapshot;
  dispatch(action: WorldAction): void;
  emit(input: EmitEventInput): AgentEvent;
  handoff(params: {
    from: AgentId;
    to: AgentId;
    reason: string;
    entityId?: string | undefined;
    parentId?: string | undefined;
  }): AgentEvent;
  decide(req: DecisionRequest): Promise<DecisionResult>;
  routing: RoutingPort;
  brief?: BriefPort | undefined;
}

export interface Agent {
  readonly id: AgentRoleId;
  readonly name: string;
  onEvent?(event: AgentEvent, ctx: AgentContext): Promise<void> | void;
  onTick?(world: WorldSnapshot, ctx: AgentContext): Promise<void> | void;
}

/**
 * Pure deterministic fallback routing port for offline core simulation and tests.
 */
export function createDeterministicRoutingPort(): RoutingPort {
  const buildRoute = (
    fromId: string,
    toId: string,
    points: readonly LatLng[],
    variant: 'baseline' | 'detour',
    activeHazards: readonly Hazard[],
    vehicleId?: string,
  ): RoutePlan => {
    const distanceM = Math.max(100, Math.round(polylineLengthM(points)));
    const durationS = Math.round(distanceM / (30_000 / 3600));
    const hazardsHit = activeHazards
      .filter((h) => polylineIntersectsPolygon(points, h.polygon))
      .map((h) => h.zoneId);

    const route: RoutePlan = {
      id: newId('route'),
      fromId,
      toId,
      polyline: encodePolyline(points),
      distanceM,
      durationS,
      variant,
      source: 'fallback',
      hazardsHit,
    };
    if (vehicleId !== undefined) {
      route.vehicleId = vehicleId;
    }
    return route;
  };

  return {
    async getBaselineRoute(fromId, toId, fromLoc, toLoc) {
      const mid: LatLng = {
        lat: (fromLoc.lat + toLoc.lat) / 2,
        lng: (fromLoc.lng + toLoc.lng) / 2,
      };
      return Promise.resolve(buildRoute(fromId, toId, [fromLoc, mid, toLoc], 'baseline', []));
    },

    async findSafeRoute(params) {
      const { vehicleId, fromId, toId, fromLoc, toLoc, activeHazards } = params;
      const direct = buildRoute(
        fromId,
        toId,
        [fromLoc, toLoc],
        'baseline',
        activeHazards,
        vehicleId,
      );
      if (direct.hazardsHit.length === 0) {
        return Promise.resolve({ routes: [direct], blocked: false });
      }

      const chordBearing = bearingDeg(fromLoc, toLoc);
      const mid: LatLng = {
        lat: (fromLoc.lat + toLoc.lat) / 2,
        lng: (fromLoc.lng + toLoc.lng) / 2,
      };
      const dist = haversineM(fromLoc, toLoc);
      const offsetM = Math.max(1200, Math.min(4000, dist * 0.35));

      const candidates: RoutePlan[] = [];
      for (const perpOffset of [90, -90]) {
        const via = destinationPoint(mid, offsetM, (chordBearing + perpOffset + 360) % 360);
        const alt = buildRoute(
          fromId,
          toId,
          [fromLoc, via, toLoc],
          'detour',
          activeHazards,
          vehicleId,
        );
        if (alt.hazardsHit.length === 0) {
          candidates.push(alt);
        }
      }

      if (candidates.length === 0) {
        // Try wider bypass if first offset still clipped a hazard
        for (const perpOffset of [90, -90]) {
          const via = destinationPoint(mid, offsetM * 2.2, (chordBearing + perpOffset + 360) % 360);
          const alt = buildRoute(
            fromId,
            toId,
            [fromLoc, via, toLoc],
            'detour',
            activeHazards,
            vehicleId,
          );
          if (alt.hazardsHit.length === 0) {
            candidates.push(alt);
          }
        }
      }

      candidates.sort((a, b) => a.durationS - b.durationS);
      return Promise.resolve({
        routes: candidates,
        blocked: candidates.length === 0,
      });
    },
  };
}

export function createRulesOnlyDecisionEngine(): DecisionEnginePort {
  return {
    async decide(req) {
      const answers = req.rules ? req.rules() : {};
      const lowConfidence: string[] = [];
      for (const [qId, ans] of Object.entries(answers)) {
        if (ans.confidence < 0.7) {
          lowConfidence.push(qId);
        }
      }
      return Promise.resolve({
        id: newId('dec'),
        provider: 'rules',
        answers,
        lowConfidence,
        cached: false,
        latencyMs: 0,
      });
    },
  };
}

export interface MessageBusOptions {
  getWorld: () => WorldSnapshot;
  dispatch: (action: WorldAction) => void;
  decisionEngine?: DecisionEnginePort | undefined;
  routing?: RoutingPort | undefined;
  brief?: BriefPort | undefined;
  bufferCapacity?: number | undefined;
}

export class MessageBus {
  private readonly agents: Agent[] = [];
  private readonly buffer: AgentEvent[] = [];
  private readonly bufferCapacity: number;
  private readonly subscribers = new Set<(event: AgentEvent) => void>();
  private readonly inFlightAgents = new Set<AgentRoleId>();
  private readonly pendingQueue: AgentEvent[] = [];
  private drainingPromise: Promise<void> | null = null;
  private seq = 0;

  private readonly getWorldFn: () => WorldSnapshot;
  private readonly dispatchFn: (action: WorldAction) => void;
  private readonly decisionEngine: DecisionEnginePort;
  private readonly routing: RoutingPort;
  private readonly briefPort: BriefPort | undefined;

  constructor(options: MessageBusOptions) {
    this.getWorldFn = options.getWorld;
    this.dispatchFn = options.dispatch;
    this.decisionEngine = options.decisionEngine ?? createRulesOnlyDecisionEngine();
    this.routing = options.routing ?? createDeterministicRoutingPort();
    this.briefPort = options.brief;
    this.bufferCapacity = options.bufferCapacity ?? 500;
  }

  register(agent: Agent): void {
    this.agents.push(agent);
  }

  subscribe(listener: (event: AgentEvent) => void): () => void {
    this.subscribers.add(listener);
    return () => {
      this.subscribers.delete(listener);
    };
  }

  getEvents(): readonly AgentEvent[] {
    return this.buffer;
  }

  getEventsSince(lastSeq: number): AgentEvent[] {
    return this.buffer.filter((e) => e.seq > lastSeq);
  }

  getLatestSeq(): number {
    return this.seq;
  }

  private createContext(): AgentContext {
    return {
      getWorld: () => this.getWorldFn(),
      dispatch: (action) => {
        this.dispatchFn(action);
      },
      emit: (input) => this.emit(input),
      handoff: (params) => {
        const payload: HandoffPayload = {
          from: params.from,
          to: params.to,
          reason: params.reason,
        };
        if (params.entityId !== undefined) {
          payload.entityId = params.entityId;
        }
        return this.emit({
          agent: params.from,
          type: 'agent.handoff',
          summary: `${params.from} -> ${params.to}: ${params.reason}`,
          payload,
          parentId: params.parentId,
        });
      },
      decide: (req) => this.decisionEngine.decide(req),
      routing: this.routing,
      brief: this.briefPort,
    };
  }

  emit(input: EmitEventInput): AgentEvent {
    this.seq += 1;
    const world = this.getWorldFn();
    const event: AgentEvent = {
      id: newId('evt'),
      seq: this.seq,
      simTime: input.simTime ?? world.simTimeS,
      agent: input.agent,
      type: input.type,
      summary: input.summary,
      payload: input.payload,
    };
    if (input.parentId !== undefined) {
      event.parentId = input.parentId;
    }
    if (input.decisionId !== undefined) {
      event.decisionId = input.decisionId;
    }

    this.buffer.push(event);
    if (this.buffer.length > this.bufferCapacity) {
      this.buffer.shift();
    }

    for (const listener of this.subscribers) {
      try {
        listener(event);
      } catch {
        // Isolate subscriber errors from simulation loop
      }
    }

    this.pendingQueue.push(event);
    return event;
  }

  async drain(): Promise<void> {
    if (this.drainingPromise !== null) {
      return this.drainingPromise;
    }

    this.drainingPromise = this.runDrain().finally(() => {
      this.drainingPromise = null;
    });
    return this.drainingPromise;
  }

  private async runDrain(): Promise<void> {
    const ctx = this.createContext();
    while (this.pendingQueue.length > 0) {
      const event = this.pendingQueue.shift();
      if (event === undefined || event.type === 'agent.error') continue;

      for (const agent of this.agents) {
        if (!agent.onEvent) continue;
        try {
          await agent.onEvent(event, ctx);
        } catch (err) {
          this.recordAgentError(agent, err);
        }
      }
    }
  }

  async tick(): Promise<void> {
    const ctx = this.createContext();
    const world = this.getWorldFn();

    for (const agent of this.agents) {
      if (!agent.onTick) continue;
      if (this.inFlightAgents.has(agent.id)) {
        continue;
      }

      this.inFlightAgents.add(agent.id);
      try {
        await agent.onTick(world, ctx);
      } catch (err) {
        this.recordAgentError(agent, err);
      } finally {
        this.inFlightAgents.delete(agent.id);
      }
    }

    await this.drain();
  }

  private recordAgentError(agent: Agent, err: unknown): void {
    const message = err instanceof Error ? err.message : String(err);
    const world = this.getWorldFn();
    this.dispatchFn({
      type: 'update_agent_card',
      card: {
        id: agent.id,
        name: agent.name,
        status: 'error',
        lastSummary: `Error: ${message}`,
        updatedSim: world.simTimeS,
      },
    });
    this.emit({
      agent: agent.id,
      type: 'agent.error',
      summary: `${agent.name} error: ${message}`,
      payload: { error: message },
    });
  }
}

export { decodePolyline };
