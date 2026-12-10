import {
  type AgentEvent,
  type AppMode,
  type Command,
  type DangerLevel,
  type DecisionRecord,
  type Hazard,
  type OverrideItem,
  type ReliefRequest,
  type ScenarioMeta,
  type SituationBrief,
  type SseTickPayload,
  type WeatherCellObs,
  type WorldSnapshot,
  BrokerAgent,
  CLOUDBURST_SCENARIO,
  CommanderAgent,
  MessageBus,
  NavigatorAgent,
  SEED_WEATHER_CELLS,
  SentinelAgent,
  applyWorldAction,
  createInitialWorld,
  inflateHazardPolygon,
  isDemoOnlyCommand,
  newId,
  sanitizeNote,
  stepWorld,
} from '@aegis/core';
import type { BudgetGovernor } from '../budget/index.js';
import type { DecisionEngine } from '../decision/index.js';
import type { Logger } from '../infra/index.js';
import type { HydrogenClient } from '../providers/hydrogen.js';
import type { OpenMeteoClient } from '../providers/openmeteo.js';
import type { RoutingService } from '../routing/index.js';
import {
  createServerBriefPort,
  createServerRoutingPort,
  toCoreBudgetSnapshot,
} from './adapters.js';

export const MAX_SESSIONS_PER_IP = 3;
export const MAX_SESSIONS_TOTAL = 50;
export const MAX_SUBSCRIBERS_PER_SESSION = 10;
export const SESSION_IDLE_TTL_MS = 20 * 60 * 1000;
export const TICK_INTERVAL_MS = 250;
export const SSE_RING_BUFFER_SIZE = 500;
export const LIVE_WEATHER_POLL_MS = 10 * 60 * 1000;

export type SseFrame =
  | { id: string; seq: number; event: 'snapshot'; data: WorldSnapshot }
  | { id: string; seq: number; event: 'tick'; data: SseTickPayload }
  | { id: string; seq: number; event: 'agent_event'; data: AgentEvent }
  | { id: string; seq: number; event: 'budget'; data: ReturnType<typeof toCoreBudgetSnapshot> };

export type SseSubscriber = (frame: SseFrame) => void;

export type SessionErrorStatus = 400 | 404 | 409 | 429;

export class SessionError extends Error {
  readonly code:
    | 'SESSION_NOT_FOUND'
    | 'RATE_LIMITED'
    | 'BAD_REQUEST'
    | 'DEMO_ONLY_COMMAND'
    | 'NOT_FOUND'
    | 'CONFLICT';
  readonly status: SessionErrorStatus;

  constructor(
    code:
      | 'SESSION_NOT_FOUND'
      | 'RATE_LIMITED'
      | 'BAD_REQUEST'
      | 'DEMO_ONLY_COMMAND'
      | 'NOT_FOUND'
      | 'CONFLICT',
    message: string,
    status: SessionErrorStatus,
  ) {
    super(message);
    this.name = 'SessionError';
    this.code = code;
    this.status = status;
  }
}

interface SessionRecord {
  id: string;
  clientIp: string;
  mode: AppMode;
  scenarioId: string;
  seed: number;
  world: WorldSnapshot;
  bus: MessageBus;
  firedScriptEvents: Set<string>;
  subscribers: Set<SseSubscriber>;
  ringBuffer: SseFrame[];
  sseSeq: number;
  tickTimer: ReturnType<typeof setInterval> | null;
  tickInFlight: boolean;
  opChain: Promise<void>;
  lastActiveMs: number;
  lastLivePollMs: number;
  unsubscribeBus: () => void;
}

export interface SessionManagerOptions {
  budget: BudgetGovernor;
  decisionEngine: DecisionEngine;
  routing: RoutingService;
  hydrogen: HydrogenClient;
  openMeteo?: OpenMeteoClient;
  logger?: Logger;
  now?: () => number;
  maxSessionsPerIp?: number;
  maxSessionsTotal?: number;
  idleTtlMs?: number;
}

export class SessionManager {
  private readonly sessions = new Map<string, SessionRecord>();
  private readonly budget: BudgetGovernor;
  private readonly decisionEngine: DecisionEngine;
  private readonly routing: RoutingService;
  private readonly hydrogen: HydrogenClient;
  private readonly openMeteo: OpenMeteoClient | undefined;
  private readonly logger: Logger | undefined;
  private readonly now: () => number;
  private readonly maxPerIp: number;
  private readonly maxTotal: number;
  private readonly idleTtlMs: number;

  constructor(options: SessionManagerOptions) {
    this.budget = options.budget;
    this.decisionEngine = options.decisionEngine;
    this.routing = options.routing;
    this.hydrogen = options.hydrogen;
    this.openMeteo = options.openMeteo;
    this.logger = options.logger;
    this.now = options.now ?? (() => Date.now());
    this.maxPerIp = options.maxSessionsPerIp ?? MAX_SESSIONS_PER_IP;
    this.maxTotal = options.maxSessionsTotal ?? MAX_SESSIONS_TOTAL;
    this.idleTtlMs = options.idleTtlMs ?? SESSION_IDLE_TTL_MS;
  }

  listScenarios(): ScenarioMeta[] {
    return [
      {
        id: CLOUDBURST_SCENARIO.id,
        name: CLOUDBURST_SCENARIO.name,
        description: CLOUDBURST_SCENARIO.description,
        durationSimS: CLOUDBURST_SCENARIO.durationSimS,
        mode: 'demo',
      },
      {
        id: 'live',
        name: 'Hyderabad Live Weather',
        description:
          'Real-time Open-Meteo Hyderabad weather & GloFAS river discharge with simulated fleet and stock.',
        durationSimS: 3600,
        mode: 'live',
      },
    ];
  }

  createSession(params: {
    mode: AppMode;
    scenarioId?: string | undefined;
    seed?: number | undefined;
    clientIp: string;
  }): WorldSnapshot {
    this.sweepExpired();

    if (this.sessions.size >= this.maxTotal) {
      throw new SessionError(
        'RATE_LIMITED',
        `Maximum concurrent sessions (${String(this.maxTotal)}) reached`,
        429,
      );
    }

    let ipCount = 0;
    for (const s of this.sessions.values()) {
      if (s.clientIp === params.clientIp) {
        ipCount += 1;
      }
    }
    if (ipCount >= this.maxPerIp) {
      throw new SessionError(
        'RATE_LIMITED',
        `Maximum sessions per IP (${String(this.maxPerIp)}) reached`,
        429,
      );
    }

    const sessionId = newId('sess');
    const scenarioId = params.scenarioId ?? (params.mode === 'demo' ? 'cloudburst' : 'live');
    if (params.mode === 'demo' && scenarioId !== 'cloudburst') {
      throw new SessionError('BAD_REQUEST', `Unknown demo scenario: ${scenarioId}`, 400);
    }
    if (params.mode === 'live' && scenarioId !== 'live') {
      throw new SessionError('BAD_REQUEST', `Unknown live scenario: ${scenarioId}`, 400);
    }

    const seed = params.seed ?? 42;
    const world = createInitialWorld({
      sessionId,
      mode: params.mode,
      scenarioId,
      seed,
      speed: 1,
    });

    const record: SessionRecord = {
      id: sessionId,
      clientIp: params.clientIp,
      mode: params.mode,
      scenarioId,
      seed,
      world,
      bus: new MessageBus({
        getWorld: () => world,
        dispatch: () => {},
      }),
      firedScriptEvents: new Set<string>(),
      subscribers: new Set<SseSubscriber>(),
      ringBuffer: [],
      sseSeq: 0,
      tickTimer: null,
      tickInFlight: false,
      opChain: Promise.resolve(),
      lastActiveMs: this.now(),
      lastLivePollMs: 0,
      unsubscribeBus: () => {},
    };

    this.initBus(record);
    this.sessions.set(sessionId, record);

    if (params.mode === 'demo') {
      this.applyDemoEnvironment(record);
    } else if (this.openMeteo) {
      void this.withSessionLock(record, () => this.pollLiveWeather(record));
    }

    this.logger?.info('session.created', {
      sessionId,
      mode: params.mode,
      scenarioId,
      clientIp: params.clientIp,
    });

    return record.world;
  }

  getSnapshot(sessionId: string): WorldSnapshot {
    const session = this.requireSession(sessionId);
    session.lastActiveMs = this.now();
    return session.world;
  }

  deleteSession(sessionId: string): boolean {
    const session = this.sessions.get(sessionId);
    if (!session) return false;
    this.stopTickLoop(session);
    session.unsubscribeBus();
    session.subscribers.clear();
    this.sessions.delete(sessionId);
    this.budget.clearSession(sessionId);
    return true;
  }

  subscribe(sessionId: string, subscriber: SseSubscriber, lastEventId?: string): () => void {
    const session = this.requireSession(sessionId);
    if (session.subscribers.size >= MAX_SUBSCRIBERS_PER_SESSION) {
      throw new SessionError(
        'RATE_LIMITED',
        `Maximum SSE subscribers (${String(MAX_SUBSCRIBERS_PER_SESSION)}) reached`,
        429,
      );
    }
    session.lastActiveMs = this.now();

    // Always send initial snapshot
    subscriber({
      id: String(session.sseSeq),
      seq: session.sseSeq,
      event: 'snapshot',
      data: session.world,
    });

    // Replay missed agent events if Last-Event-ID is provided
    if (lastEventId !== undefined && lastEventId.trim().length > 0) {
      const parsedId = Number.parseInt(lastEventId.trim(), 10);
      if (Number.isFinite(parsedId) && parsedId >= 0) {
        for (const frame of session.ringBuffer) {
          if (frame.event === 'agent_event' && frame.seq > parsedId) {
            subscriber(frame);
          }
        }
      }
    }

    session.subscribers.add(subscriber);
    this.ensureTickLoop(session);

    return () => {
      session.subscribers.delete(subscriber);
      if (session.subscribers.size === 0) {
        this.stopTickLoop(session);
      }
    };
  }

  async stepSession(sessionId: string, dtRealS = 0.25): Promise<WorldSnapshot> {
    const session = this.requireSession(sessionId);
    return this.withSessionLock(session, async () => {
      if (!this.sessions.has(sessionId)) return session.world;

      if (!session.world.paused) {
        const stepRes = stepWorld(session.world, dtRealS);
        session.world = stepRes.world;

        for (const vehicleId of stepRes.arrivedVehicleIds) {
          const vehicle = session.world.fleet.find((v) => v.id === vehicleId);
          session.bus.emit({
            agent: 'commander',
            type: 'delivery.completed',
            summary: `Vehicle ${vehicleId} completed delivery`,
            payload: {
              vehicleId,
              campId: vehicle?.targetCampId,
              orderId: vehicle?.orderId,
            },
          });
        }

        if (session.mode === 'demo') {
          this.applyDemoEnvironment(session);
        } else if (this.openMeteo && this.now() - session.lastLivePollMs >= LIVE_WEATHER_POLL_MS) {
          await this.pollLiveWeather(session);
        }

        await session.bus.tick();
        this.broadcastTick(session);
      }

      return session.world;
    });
  }

  async executeCommand(sessionId: string, cmd: Command): Promise<WorldSnapshot> {
    const session = this.requireSession(sessionId);
    session.lastActiveMs = this.now();

    if (session.mode === 'live' && isDemoOnlyCommand(cmd)) {
      throw new SessionError(
        'DEMO_ONLY_COMMAND',
        `Command "${cmd.type}" is only available in demo mode`,
        400,
      );
    }

    return this.withSessionLock(session, async () => this.runCommandLocked(session, cmd));
  }

  private async runCommandLocked(session: SessionRecord, cmd: Command): Promise<WorldSnapshot> {
    switch (cmd.type) {
      case 'pause':
        session.world = applyWorldAction(session.world, { type: 'set_paused', paused: true });
        break;
      case 'resume':
        session.world = applyWorldAction(session.world, { type: 'set_paused', paused: false });
        break;
      case 'speed':
        session.world = applyWorldAction(session.world, { type: 'set_speed', speed: cmd.speed });
        break;
      case 'reset':
        this.resetSession(session, cmd.scenarioId, cmd.seed);
        break;
      case 'set_rain':
        session.world = applyWorldAction(session.world, {
          type: 'set_rain_override',
          rainMmH: cmd.rainMmH,
        });
        this.applyDemoEnvironment(session);
        await session.bus.drain();
        break;
      case 'inject_hazard': {
        const zone = session.world.zones.find((z) => z.id === cmd.zoneId);
        if (!zone) {
          throw new SessionError('NOT_FOUND', `Unknown zoneId: ${cmd.zoneId}`, 404);
        }
        const level: DangerLevel = cmd.level ?? 3;
        const hazard: Hazard = {
          id: newId('haz'),
          zoneId: zone.id,
          level,
          polygon: inflateHazardPolygon(zone, level),
          activatedSim: session.world.simTimeS,
          manual: true,
        };
        session.world = applyWorldAction(session.world, { type: 'upsert_hazard', hazard });
        session.world = applyWorldAction(session.world, {
          type: 'upsert_zone_state',
          state: {
            ...(session.world.zoneStates[zone.id] ?? {
              zoneId: zone.id,
              rainMmH: 25,
              rain3hMm: 50,
              rain24hMm: 80,
              windKph: 30,
              rainTrend: 'rising',
            }),
            danger: level,
            closure: level >= 3,
            source: 'rules',
            updatedSim: session.world.simTimeS,
          },
        });
        session.bus.emit({
          agent: 'human',
          type: 'hazard.activated',
          summary: `Manual hazard L${String(level)} injected at ${zone.name}`,
          payload: { zoneId: zone.id, level, closure: level >= 3 },
        });
        await session.bus.drain();
        break;
      }
      case 'clear_hazard': {
        const zone = session.world.zones.find((z) => z.id === cmd.zoneId);
        if (!zone) {
          throw new SessionError('NOT_FOUND', `Unknown zoneId: ${cmd.zoneId}`, 404);
        }
        session.world = applyWorldAction(session.world, {
          type: 'clear_hazard',
          zoneId: zone.id,
          clearedSim: session.world.simTimeS,
        });
        const prev = session.world.zoneStates[zone.id];
        if (prev) {
          session.world = applyWorldAction(session.world, {
            type: 'upsert_zone_state',
            state: {
              ...prev,
              danger: 0,
              closure: false,
              source: 'rules',
              updatedSim: session.world.simTimeS,
            },
          });
        }
        session.bus.emit({
          agent: 'human',
          type: 'hazard.cleared',
          summary: `Manual hazard cleared at ${zone.name}`,
          payload: { zoneId: zone.id },
        });
        await session.bus.drain();
        break;
      }
      case 'create_request': {
        const camp = session.world.camps.find((c) => c.id === cmd.campId);
        if (!camp) {
          throw new SessionError('NOT_FOUND', `Unknown campId: ${cmd.campId}`, 404);
        }
        const req: ReliefRequest = {
          id: newId('req'),
          campId: camp.id,
          items: { ...cmd.items },
          priority: cmd.priority,
          note: cmd.note !== undefined ? sanitizeNote(cmd.note, 280) : undefined,
          createdSim: session.world.simTimeS,
          status: 'pending',
        };
        session.world = applyWorldAction(session.world, { type: 'add_request', request: req });
        session.bus.emit({
          agent: 'human',
          type: 'order.requested',
          summary: `Relief request ${req.id} (${req.priority}) for ${camp.name}`,
          payload: { requestId: req.id, campId: camp.id, priority: req.priority },
        });
        await session.bus.drain();
        break;
      }
      case 'resolve_override': {
        const existing = session.world.overrides.find((o) => o.id === cmd.overrideId);
        if (!existing) {
          throw new SessionError('NOT_FOUND', `Unknown overrideId: ${cmd.overrideId}`, 404);
        }
        if (existing.status !== 'pending') {
          throw new SessionError('CONFLICT', `Override ${cmd.overrideId} already resolved`, 409);
        }
        const resolved: OverrideItem = {
          ...existing,
          status: cmd.resolution,
          resolvedBy: cmd.resolvedBy ? sanitizeNote(cmd.resolvedBy, 64) : 'commander',
          resolvedSim: session.world.simTimeS,
        };
        session.world = applyWorldAction(session.world, {
          type: 'upsert_override',
          item: resolved,
        });
        session.bus.emit({
          agent: 'human',
          type: 'override.resolved',
          summary: `Override ${resolved.id} ${resolved.status} by ${resolved.resolvedBy ?? 'commander'}`,
          payload: {
            overrideId: resolved.id,
            questionId: resolved.questionId,
            resolution: resolved.status,
          },
        });
        await session.bus.drain();
        break;
      }
    }

    this.broadcastTick(session);
    return session.world;
  }

  async generateBrief(sessionId: string): Promise<SituationBrief> {
    const session = this.requireSession(sessionId);
    session.lastActiveMs = this.now();

    return this.withSessionLock(session, async () => {
      const briefPort = createServerBriefPort(this.hydrogen, session.id);
      if (!briefPort.generateSituationBrief) {
        throw new SessionError('BAD_REQUEST', 'Brief generation unavailable', 400);
      }
      const brief = await briefPort.generateSituationBrief(session.world);
      session.world = applyWorldAction(session.world, { type: 'set_brief', brief });
      session.bus.emit({
        agent: 'commander',
        type: 'brief.generated',
        summary: brief.headline,
        payload: { source: brief.source, generatedSim: brief.generatedSim },
      });
      return brief;
    });
  }

  getActiveSessionCount(): number {
    return this.sessions.size;
  }

  dispose(): void {
    for (const [sessionId, session] of this.sessions.entries()) {
      this.stopTickLoop(session);
      session.unsubscribeBus();
      session.subscribers.clear();
      this.budget.clearSession(sessionId);
    }
    this.sessions.clear();
  }

  private withSessionLock<T>(session: SessionRecord, fn: () => Promise<T>): Promise<T> {
    const next = session.opChain.then(fn, fn);
    session.opChain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private initBus(session: SessionRecord): void {
    session.unsubscribeBus();

    const routingPort = createServerRoutingPort(this.routing);
    const briefPort = createServerBriefPort(this.hydrogen, session.id);

    const bus = new MessageBus({
      getWorld: () => session.world,
      dispatch: (action) => {
        session.world = applyWorldAction(session.world, action);
      },
      decisionEngine: {
        decide: async (req) => {
          const outcome = await this.decisionEngine.decide(req);
          const record: DecisionRecord = {
            id: outcome.id,
            simTime: session.world.simTimeS,
            purpose: req.purpose,
            stateHash: outcome.stateHash,
            provider: outcome.provider,
            ladder: outcome.ladder,
            cached: outcome.cached,
            latencyMs: outcome.latencyMs,
            answers: outcome.answers,
            ...(outcome.rulesBaseline ? { rulesBaseline: outcome.rulesBaseline } : {}),
            ...(outcome.usage ? { usage: outcome.usage } : {}),
            escalatedFrom: outcome.escalatedFrom,
            lowConfidence: outcome.lowConfidence,
          };
          session.world = applyWorldAction(session.world, {
            type: 'record_decision',
            decision: record,
          });

          const agentId = req.purpose === 'field_report' ? 'system' : req.purpose;
          for (const ov of outcome.overrides) {
            const ovWithSim: OverrideItem = {
              ...ov,
              createdSim: session.world.simTimeS,
            };
            session.world = applyWorldAction(session.world, {
              type: 'upsert_override',
              item: ovWithSim,
            });
            session.world = applyWorldAction(session.world, {
              type: 'patch_kpis',
              patch: { overridesTriggered: session.world.kpis.overridesTriggered + 1 },
            });
            session.bus.emit({
              agent: agentId,
              type: 'override.requested',
              summary: `Override required for ${ov.questionId}`,
              payload: {
                overrideId: ov.id,
                questionId: ov.questionId,
                safeDefault: ov.safeDefault,
              },
              decisionId: outcome.id,
            });
          }

          return outcome;
        },
      },
      routing: routingPort,
      brief: briefPort,
      bufferCapacity: SSE_RING_BUFFER_SIZE,
    });

    bus.register(new SentinelAgent());
    bus.register(new BrokerAgent());
    bus.register(new NavigatorAgent());
    bus.register(new CommanderAgent());

    session.unsubscribeBus = bus.subscribe((event) => {
      this.pushSseFrame(session, 'agent_event', event);
    });
    session.bus = bus;
  }

  private resetSession(session: SessionRecord, scenarioId?: string, seed?: number): void {
    const nextScenario = scenarioId ?? session.scenarioId;
    const nextSeed = seed ?? session.seed;
    session.scenarioId = nextScenario;
    session.seed = nextSeed;
    session.firedScriptEvents.clear();
    session.world = createInitialWorld({
      sessionId: session.id,
      mode: session.mode,
      scenarioId: nextScenario,
      seed: nextSeed,
      speed: 1,
    });
    this.initBus(session);
    if (session.mode === 'demo') {
      this.applyDemoEnvironment(session);
    }
    this.pushSseFrame(session, 'snapshot', session.world);
  }

  private applyDemoEnvironment(session: SessionRecord): void {
    const simTimeS = session.world.simTimeS;
    const obsMap: Record<string, WeatherCellObs> = {};
    for (const cell of SEED_WEATHER_CELLS) {
      obsMap[cell.id] = CLOUDBURST_SCENARIO.weatherAt(
        simTimeS,
        cell.id,
        session.seed,
        session.world.rainOverrideMmH,
      );
    }
    const riverObs = CLOUDBURST_SCENARIO.riverAt(simTimeS);
    const stormPhase = CLOUDBURST_SCENARIO.stormPhaseAt(simTimeS);

    session.world = applyWorldAction(session.world, {
      type: 'upsert_weather',
      obs: obsMap,
      riverObs,
    });
    session.world = applyWorldAction(session.world, {
      type: 'set_storm_phase',
      stormPhase,
    });

    for (const evt of CLOUDBURST_SCENARIO.events) {
      if (evt.atSimS <= simTimeS && !session.firedScriptEvents.has(evt.id)) {
        session.firedScriptEvents.add(evt.id);
        const req: ReliefRequest = {
          ...evt.request,
          createdSim: simTimeS,
        };
        session.world = applyWorldAction(session.world, { type: 'add_request', request: req });
        session.bus.emit({
          agent: 'system',
          type: 'order.requested',
          summary: `Scenario request ${req.id} (${req.priority}) for ${req.campId}`,
          payload: { requestId: req.id, campId: req.campId, priority: req.priority },
        });
      }
    }
  }

  private async pollLiveWeather(session: SessionRecord): Promise<void> {
    if (!this.openMeteo) return;
    try {
      const [cells, riverStations] = await Promise.all([
        this.openMeteo.getForecast(),
        this.openMeteo.getFlood(),
      ]);
      session.lastLivePollMs = this.now();
      const obsMap: Record<string, WeatherCellObs> = {};
      let maxRainMmH = 0;
      for (const cell of cells) {
        obsMap[cell.cellId] = cell;
        if (cell.rainMmH > maxRainMmH) maxRainMmH = cell.rainMmH;
      }
      const primaryStation =
        [...riverStations].sort((a, b) => b.dischargeRatio - a.dischargeRatio)[0] ?? null;
      const liveStormPhase = maxRainMmH >= 30 ? 'peak' : maxRainMmH >= 10 ? 'building' : 'calm';

      session.world = applyWorldAction(session.world, {
        type: 'upsert_weather',
        obs: obsMap,
        riverObs: primaryStation,
      });
      session.world = applyWorldAction(session.world, {
        type: 'set_storm_phase',
        stormPhase: liveStormPhase,
      });
      session.bus.emit({
        agent: 'sentinel',
        type: 'weather.updated',
        summary: 'Live Open-Meteo Hyderabad weather & GloFAS river updated',
        payload: { cells: cells.length, stale: cells.some((c) => c.stale) },
      });
      this.pushSseFrame(session, 'snapshot', session.world);
    } catch (err) {
      // Back off 60s on failure instead of stalling live polling for 10m
      session.lastLivePollMs = this.now() - LIVE_WEATHER_POLL_MS + 60_000;
      this.logger?.warn('live.weather.poll_failed', {
        sessionId: session.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private ensureTickLoop(session: SessionRecord): void {
    if (session.tickTimer !== null) return;
    session.tickTimer = setInterval(() => {
      if (session.tickInFlight || session.subscribers.size === 0) {
        return;
      }
      session.tickInFlight = true;
      void this.stepSession(session.id, TICK_INTERVAL_MS / 1000)
        .catch((err: unknown) => {
          this.logger?.warn('session.tick_error', {
            sessionId: session.id,
            error: err instanceof Error ? err.message : String(err),
          });
        })
        .finally(() => {
          session.tickInFlight = false;
        });
    }, TICK_INTERVAL_MS);
    session.tickTimer.unref();
  }

  private stopTickLoop(session: SessionRecord): void {
    if (session.tickTimer !== null) {
      clearInterval(session.tickTimer);
      session.tickTimer = null;
    }
  }

  private broadcastTick(session: SessionRecord): void {
    if (session.subscribers.size === 0) return;
    const payload: SseTickPayload = {
      seq: session.sseSeq + 1,
      simTime: session.world.simTimeS,
      paused: session.world.paused,
      speed: session.world.speed,
      stormPhase: session.world.stormPhase,
      vehicles: session.world.fleet.map((v) => ({
        id: v.id,
        lat: v.loc.lat,
        lng: v.loc.lng,
        heading: v.heading,
        state: v.state,
        progressM: v.progressM,
        routeId: v.routeId,
      })),
      zones: Object.values(session.world.zoneStates).map((z) => ({
        id: z.zoneId,
        danger: z.danger,
        closure: z.closure,
        rainMmH: z.rainMmH,
        dischargeRatio: z.dischargeRatio,
        source: z.source,
      })),
    };
    this.pushSseFrame(session, 'tick', payload);
    this.pushSseFrame(session, 'budget', toCoreBudgetSnapshot(this.budget, session.id));
  }

  private pushSseFrame<E extends SseFrame['event']>(
    session: SessionRecord,
    event: E,
    data: Extract<SseFrame, { event: E }>['data'],
  ): void {
    session.sseSeq += 1;
    const frame = {
      id: String(session.sseSeq),
      seq: session.sseSeq,
      event,
      data,
    } as SseFrame;

    session.ringBuffer.push(frame);
    if (session.ringBuffer.length > SSE_RING_BUFFER_SIZE) {
      session.ringBuffer.shift();
    }

    for (const sub of session.subscribers) {
      try {
        sub(frame);
      } catch {
        // Isolate subscriber errors
      }
    }
  }

  private requireSession(sessionId: string): SessionRecord {
    this.sweepExpired();
    const session = this.sessions.get(sessionId);
    if (!session) {
      throw new SessionError('SESSION_NOT_FOUND', `Session not found: ${sessionId}`, 404);
    }
    return session;
  }

  private sweepExpired(): void {
    const cutoff = this.now() - this.idleTtlMs;
    for (const [id, session] of this.sessions.entries()) {
      if (session.lastActiveMs < cutoff) {
        this.deleteSession(id);
      }
    }
  }
}
