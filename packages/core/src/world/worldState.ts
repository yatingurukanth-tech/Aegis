import {
  SEED_CAMPS,
  SEED_DEPOTS,
  SEED_FLEET,
  SEED_WEATHER_CELLS,
  SEED_ZONES,
} from '../data/seed.js';
import { pointInPolygon } from '../geo/polygon.js';
import { advanceVehicle } from '../motion/vehicleMotion.js';
import type { DecisionRecord, OverrideItem, SituationBrief } from '../schemas/decision.js';
import type {
  AppMode,
  Depot,
  Hazard,
  PurchaseOrder,
  ReliefRequest,
  RiverObs,
  RoutePlan,
  SimSpeed,
  StormPhase,
  Vehicle,
  WeatherCellObs,
  ZoneState,
} from '../schemas/domain.js';
import type { AgentCardState, KpiMetrics } from '../schemas/events.js';
import type { WorldSnapshot } from '../schemas/world.js';
import { advanceClock } from './clock.js';

export interface CreateWorldOptions {
  sessionId: string;
  mode: AppMode;
  scenarioId?: string | undefined;
  seed?: number | undefined;
  speed?: SimSpeed | undefined;
}

const DEFAULT_AGENT_CARDS: readonly AgentCardState[] = [
  { id: 'sentinel', name: 'Weather & Hazard Sentinel', status: 'idle', updatedSim: 0 },
  { id: 'broker', name: 'Supply & Inventory Broker', status: 'idle', updatedSim: 0 },
  { id: 'navigator', name: 'Safe-Route Navigator', status: 'idle', updatedSim: 0 },
  { id: 'commander', name: 'Dispatch Commander', status: 'idle', updatedSim: 0 },
];

function buildInitialZoneStates(): Record<string, ZoneState> {
  const states: Record<string, ZoneState> = {};
  for (const zone of SEED_ZONES) {
    states[zone.id] = {
      zoneId: zone.id,
      rainMmH: 0,
      rain3hMm: 0,
      rain24hMm: 0,
      windKph: 10,
      danger: 0,
      closure: false,
      rainTrend: 'steady',
      source: 'rules',
      updatedSim: 0,
    };
  }
  return states;
}

function buildInitialWeatherObs(): Record<string, WeatherCellObs> {
  const obs: Record<string, WeatherCellObs> = {};
  const nowIso = new Date(0).toISOString();
  for (const cell of SEED_WEATHER_CELLS) {
    obs[cell.id] = {
      cellId: cell.id,
      rainMmH: 0,
      rainNext3hMm: 0,
      rain24hMm: 0,
      windKph: 10,
      rainTrend: 'steady',
      observedAt: nowIso,
    };
  }
  return obs;
}

export function createInitialKpis(): KpiMetrics {
  return {
    requestsTotal: 0,
    ordersDelivered: 0,
    reroutesCount: 0,
    overridesTriggered: 0,
    overridesResolved: 0,
    hazardExposureSeconds: 0,
    splitOrdersCount: 0,
  };
}

/**
 * Creates a fresh, deterministic initial `WorldSnapshot` from seed data.
 */
export function createInitialWorld(options: CreateWorldOptions): WorldSnapshot {
  return {
    sessionId: options.sessionId,
    mode: options.mode,
    scenarioId: options.scenarioId ?? (options.mode === 'demo' ? 'cloudburst' : 'live'),
    seed: options.seed ?? 42,
    simTimeS: 0,
    speed: options.speed ?? 1,
    paused: false,
    stormPhase: 'calm',
    rainOverrideMmH: null,
    zones: SEED_ZONES.map((z) => ({ ...z, polygon: z.polygon.map((p) => ({ ...p })) })),
    zoneStates: buildInitialZoneStates(),
    hazards: [],
    depots: SEED_DEPOTS.map((d) => ({
      ...d,
      stock: { ...d.stock },
      reserved: { ...(d.reserved ?? {}) },
    })),
    camps: SEED_CAMPS.map((c) => ({ ...c, loc: { ...c.loc } })),
    fleet: SEED_FLEET.map((v) => ({
      ...v,
      loc: { ...v.loc },
      capacity: { ...v.capacity },
      cargo: { ...v.cargo },
    })),
    routes: [],
    requests: [],
    orders: [],
    overrides: [],
    decisions: {},
    weatherCells: SEED_WEATHER_CELLS.map((c) => ({ ...c, loc: { ...c.loc } })),
    weatherObs: buildInitialWeatherObs(),
    riverObs: null,
    agents: DEFAULT_AGENT_CARDS.map((a) => ({ ...a })),
    brief: null,
    kpis: createInitialKpis(),
  };
}

export type WorldAction =
  | { type: 'set_paused'; paused: boolean }
  | { type: 'set_speed'; speed: SimSpeed }
  | { type: 'set_rain_override'; rainMmH: number | null }
  | { type: 'set_storm_phase'; stormPhase: StormPhase }
  | { type: 'upsert_weather'; obs: Record<string, WeatherCellObs>; riverObs?: RiverObs | null }
  | { type: 'upsert_zone_state'; state: ZoneState }
  | { type: 'upsert_hazard'; hazard: Hazard }
  | { type: 'clear_hazard'; zoneId: string; clearedSim: number }
  | { type: 'add_request'; request: ReliefRequest }
  | { type: 'update_request_status'; requestId: string; status: ReliefRequest['status'] }
  | { type: 'upsert_order'; order: PurchaseOrder }
  | { type: 'update_depot'; depot: Depot }
  | { type: 'upsert_route'; route: RoutePlan }
  | { type: 'update_vehicle'; vehicle: Vehicle }
  | { type: 'upsert_override'; item: OverrideItem }
  | { type: 'record_decision'; decision: DecisionRecord }
  | { type: 'update_agent_card'; card: AgentCardState }
  | { type: 'set_brief'; brief: SituationBrief | null }
  | { type: 'patch_kpis'; patch: Partial<KpiMetrics> };

/**
 * Pure reducer for applying discrete state updates to `WorldSnapshot`.
 */
export function applyWorldAction(world: WorldSnapshot, action: WorldAction): WorldSnapshot {
  switch (action.type) {
    case 'set_paused':
      return { ...world, paused: action.paused };
    case 'set_speed':
      return { ...world, speed: action.speed };
    case 'set_rain_override':
      return { ...world, rainOverrideMmH: action.rainMmH };
    case 'set_storm_phase':
      return { ...world, stormPhase: action.stormPhase };
    case 'upsert_weather':
      return {
        ...world,
        weatherObs: { ...world.weatherObs, ...action.obs },
        riverObs: action.riverObs !== undefined ? action.riverObs : world.riverObs,
      };
    case 'upsert_zone_state':
      return {
        ...world,
        zoneStates: { ...world.zoneStates, [action.state.zoneId]: action.state },
      };
    case 'upsert_hazard': {
      const idx = world.hazards.findIndex(
        (h) => h.zoneId === action.hazard.zoneId && h.clearedSim === undefined,
      );
      const hazards = [...world.hazards];
      if (idx >= 0) {
        hazards[idx] = action.hazard;
      } else {
        hazards.push(action.hazard);
      }
      return { ...world, hazards };
    }
    case 'clear_hazard':
      return {
        ...world,
        hazards: world.hazards.map((h) =>
          h.zoneId === action.zoneId && h.clearedSim === undefined
            ? { ...h, clearedSim: action.clearedSim }
            : h,
        ),
      };
    case 'add_request':
      return {
        ...world,
        requests: [...world.requests, action.request],
        kpis: { ...world.kpis, requestsTotal: world.kpis.requestsTotal + 1 },
      };
    case 'update_request_status':
      return {
        ...world,
        requests: world.requests.map((r) =>
          r.id === action.requestId ? { ...r, status: action.status } : r,
        ),
      };
    case 'upsert_order': {
      const idx = world.orders.findIndex((o) => o.id === action.order.id);
      const orders = [...world.orders];
      if (idx >= 0) {
        orders[idx] = action.order;
      } else {
        orders.push(action.order);
      }
      return { ...world, orders };
    }
    case 'update_depot':
      return {
        ...world,
        depots: world.depots.map((d) => (d.id === action.depot.id ? action.depot : d)),
      };
    case 'upsert_route': {
      const idx = world.routes.findIndex((r) => r.id === action.route.id);
      const routes = [...world.routes];
      if (idx >= 0) {
        routes[idx] = action.route;
      } else {
        routes.push(action.route);
      }
      return { ...world, routes };
    }
    case 'update_vehicle':
      return {
        ...world,
        fleet: world.fleet.map((v) => (v.id === action.vehicle.id ? action.vehicle : v)),
      };
    case 'upsert_override': {
      const idx = world.overrides.findIndex((o) => o.id === action.item.id);
      const overrides = [...world.overrides];
      if (idx >= 0) {
        overrides[idx] = action.item;
      } else {
        overrides.push(action.item);
      }
      return { ...world, overrides };
    }
    case 'record_decision':
      return {
        ...world,
        decisions: { ...world.decisions, [action.decision.id]: action.decision },
      };
    case 'update_agent_card': {
      const current = world.agents ?? [];
      const idx = current.findIndex((a) => a.id === action.card.id);
      const next = [...current];
      if (idx >= 0) {
        next[idx] = action.card;
      } else {
        next.push(action.card);
      }
      return { ...world, agents: next };
    }
    case 'set_brief':
      return { ...world, brief: action.brief };
    case 'patch_kpis':
      return { ...world, kpis: { ...world.kpis, ...action.patch } };
  }
}

export interface StepWorldResult {
  world: WorldSnapshot;
  dtSimS: number;
  arrivedVehicleIds: string[];
}

/**
 * Advances simulation time and vehicle positions, and tracks hazard exposure seconds.
 */
export function stepWorld(world: WorldSnapshot, dtRealS: number): StepWorldResult {
  const { clock, dtSimS } = advanceClock(
    { simTimeS: world.simTimeS, speed: world.speed, paused: world.paused },
    dtRealS,
    world.mode,
  );

  if (dtSimS <= 0) {
    return { world, dtSimS: 0, arrivedVehicleIds: [] };
  }

  const activeHazards = world.hazards.filter((h) => h.clearedSim === undefined);
  const routesById = new Map(world.routes.map((r) => [r.id, r]));
  const arrivedVehicleIds: string[] = [];
  const deliveredOrderIds = new Set<string>();
  let exposureAddedS = 0;
  let deliveredDelta = 0;

  const nextFleet = world.fleet.map((veh) => {
    const route = veh.routeId !== undefined ? routesById.get(veh.routeId) : undefined;
    const prevState = veh.state;
    const { vehicle: moved, arrived } = advanceVehicle(veh, route, dtSimS);
    if (arrived) {
      arrivedVehicleIds.push(moved.id);
      if (prevState === 'enroute' && moved.state === 'delivered') {
        deliveredDelta += 1;
        if (moved.orderId !== undefined) {
          deliveredOrderIds.add(moved.orderId);
        }
      }
    }

    if (moved.state === 'enroute') {
      for (const hz of activeHazards) {
        if (pointInPolygon(moved.loc, hz.polygon)) {
          exposureAddedS += dtSimS;
          break;
        }
      }
    }

    return moved;
  });

  let nextOrders = world.orders;
  let nextRequests = world.requests;
  if (deliveredOrderIds.size > 0) {
    const deliveredRequestIds = new Set<string>();
    nextOrders = world.orders.map((order) => {
      if (!deliveredOrderIds.has(order.id)) return order;
      deliveredRequestIds.add(order.requestId);
      return { ...order, status: 'delivered' as const };
    });
    nextRequests = world.requests.map((req) => {
      if (!deliveredRequestIds.has(req.id) || req.status === 'rejected') return req;
      return { ...req, status: 'delivered' as const };
    });
  }

  return {
    world: {
      ...world,
      simTimeS: clock.simTimeS,
      fleet: nextFleet,
      orders: nextOrders,
      requests: nextRequests,
      kpis: {
        ...world.kpis,
        ordersDelivered: world.kpis.ordersDelivered + deliveredDelta,
        hazardExposureSeconds: world.kpis.hazardExposureSeconds + exposureAddedS,
      },
    },
    dtSimS,
    arrivedVehicleIds,
  };
}
