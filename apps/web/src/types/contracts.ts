export type AppMode = 'demo' | 'live';
export type UserRole = 'commander' | 'observer';
export type ZoneKind = 'river' | 'lake' | 'underpass' | 'nala' | 'lowlying';
export type DangerLevel = 0 | 1 | 2 | 3 | 4;
export type DecisionProvider =
  'clef-flash' | 'clef' | 'gemini-decision-1' | 'rules' | 'recorded' | 'cached';

export type AgentId = 'sentinel' | 'broker' | 'navigator' | 'commander' | 'system' | 'human';

export interface LatLng {
  lat: number;
  lng: number;
}

export interface Zone {
  id: string;
  name: string;
  kind: ZoneKind;
  center: LatLng;
  radiusM: number;
  polygon: LatLng[];
  cellId: string;
  vulnerability: 0 | 1;
  illustrative?: boolean;
}

export interface ZoneState {
  zoneId: string;
  rainMmH: number;
  rain3hMm: number;
  rain24hMm: number;
  windKph: number;
  dischargeRatio?: number;
  danger: DangerLevel;
  dangerProbs?: number[];
  closure: boolean;
  source: DecisionProvider;
  updatedSim: number;
}

export interface Hazard {
  id: string;
  zoneId: string;
  polygon: LatLng[];
  level: DangerLevel;
  activatedSim: number;
  clearedSim?: number;
}

export type StockItemKey = 'water_l' | 'food_kits' | 'med_kits' | 'generators';

export type StockInventory = Record<StockItemKey, number>;

export interface Depot {
  id: string;
  name: string;
  loc: LatLng;
  stock: StockInventory;
  reserved?: StockInventory;
  illustrative?: boolean;
}

export interface Camp {
  id: string;
  name: string;
  loc: LatLng;
  illustrative?: boolean;
}

export type RequestPriority = 'low' | 'normal' | 'high' | 'critical';

export interface ReliefRequest {
  id: string;
  campId: string;
  items: Partial<StockInventory>;
  priority: RequestPriority;
  note?: string;
  createdSim: number;
  status?: 'pending' | 'planned' | 'dispatched' | 'delivered' | 'backordered' | 'rejected';
}

export interface PurchaseOrderLine {
  depotId: string;
  item: StockItemKey;
  qty: number;
}

export interface PurchaseOrder {
  id: string;
  requestId: string;
  lines: PurchaseOrderLine[];
  shortfall: Partial<StockInventory>;
  rationale: string;
  decisionId: string;
}

export type VehicleType = 'tanker' | 'truck' | 'medvan' | 'generator';
export type VehicleState = 'idle' | 'loading' | 'enroute' | 'holding' | 'delivered' | 'returning';

export interface Vehicle {
  id: string;
  type: VehicleType;
  capacity: Partial<StockInventory>;
  homeDepotId: string;
  loc: LatLng;
  heading?: number;
  state: VehicleState;
  routeId?: string;
  progressM: number;
  cargo: Partial<StockInventory>;
  orderId?: string;
  illustrative?: boolean;
}

export interface RoutePlan {
  id: string;
  vehicleId: string;
  fromId: string;
  toId: string;
  polyline: LatLng[];
  distanceM: number;
  durationS: number;
  variant: 'baseline' | 'detour';
  source: 'baked' | 'google' | 'osrm' | 'fallback';
  hazardsHit: string[];
  reason?: string;
}

export type Answer =
  | { type: 'noul'; p: number; confidence: number }
  | { type: 'choice'; top: string; probs: Record<string, number>; confidence: number }
  | { type: 'score'; level: number; probs: number[]; confidence: number };

export interface DecisionRecord {
  id: string;
  purpose: 'sentinel' | 'broker' | 'navigator' | 'commander' | 'field_report';
  provider: DecisionProvider;
  ladder?: DecisionProvider[];
  stateHash?: string;
  answers: Record<string, Answer>;
  lowConfidence: string[];
  escalatedFrom?: string[];
  rulesBaseline?: Record<string, Answer>;
  cached: boolean;
  latencyMs: number;
  usage?: { inputTokens?: number; neurons?: number };
  simTime: number;
}

export interface OverrideItem {
  id: string;
  decisionId: string;
  questionId: string;
  context: string;
  options: string[];
  probs?: Record<string, number>;
  safeDefault: string;
  status: 'pending' | 'approved' | 'rejected' | 'held';
  resolvedBy?: string;
  createdSim: number;
}

export type AgentEventType =
  | 'weather.updated'
  | 'hazard.activated'
  | 'hazard.cleared'
  | 'order.requested'
  | 'order.planned'
  | 'dispatch.released'
  | 'vehicle.assigned'
  | 'route.blocked'
  | 'route.replanned'
  | 'vehicle.held'
  | 'vehicle.resumed'
  | 'delivery.completed'
  | 'override.requested'
  | 'override.resolved'
  | 'agent.handoff'
  | 'agent.error'
  | 'brief.generated'
  | 'budget.updated';

export interface AgentEvent {
  id: string;
  seq: number;
  simTime: number;
  agent: AgentId;
  type: AgentEventType;
  summary: string;
  parentId?: string;
  payload: Record<string, unknown>;
  decisionId?: string;
}

export interface SituationBrief {
  headline: string;
  bullets: string[];
  risks: string[];
  nextActions: string[];
  generatedAtSim: number;
  source: 'gemini-4-hydrogen' | 'template';
}

export interface WeatherCellObs {
  cellId: string;
  name: string;
  loc: LatLng;
  rainMmH: number;
  windKph: number;
  hourlyRainMm?: number[];
  stale?: boolean;
  updatedAt?: string;
}

export interface RiverObs {
  stationId: string;
  dischargeRatio: number;
  dailyRatios?: number[];
  stale?: boolean;
}

export interface BudgetSnapshot {
  cfNeuronsUsed: number;
  cfNeuronsCap: number;
  geminiDecisionsUsed: number;
  geminiDecisionsCap: number;
  hydrogenCallsUsed: number;
  hydrogenCallsCap: number;
  mapsCallsUsed: number;
  mapsCallsCap: number;
  sessionCallsUsed: number;
  sessionCallsCap: number;
}

export interface WorldSnapshot {
  sessionId: string;
  mode: AppMode;
  scenarioId: string;
  simTime: number;
  running: boolean;
  speed: 1 | 2 | 4;
  stormPhase?: 'calm' | 'building' | 'peak' | 'receding';
  zones: Zone[];
  zoneStates: Record<string, ZoneState>;
  hazards: Hazard[];
  depots: Depot[];
  camps: Camp[];
  requests: ReliefRequest[];
  orders: PurchaseOrder[];
  vehicles: Vehicle[];
  routes: RoutePlan[];
  overrides: OverrideItem[];
  decisions: Record<string, DecisionRecord>;
  brief: SituationBrief | null;
  weatherCells: WeatherCellObs[];
  riverObs: RiverObs | null;
  budget: BudgetSnapshot;
}

export interface SseTickPayload {
  seq: number;
  simTime: number;
  running?: boolean;
  paused?: boolean;
  speed?: 1 | 2 | 4;
  stormPhase?: 'calm' | 'building' | 'peak' | 'receding';
  vehicles: Array<{
    id: string;
    lat: number;
    lng: number;
    heading?: number;
    state: VehicleState;
    progressM: number;
    routeId?: string;
  }>;
  zones: Array<{
    id: string;
    danger: DangerLevel;
    closure: boolean;
    rainMmH?: number;
    dischargeRatio?: number;
    source?: DecisionProvider;
  }>;
}

export type SessionCommand =
  | { type: 'pause' }
  | { type: 'resume' }
  | { type: 'speed'; speed: 1 | 2 | 4 }
  | { type: 'reset'; scenarioId?: string }
  | { type: 'set_rain'; rainMmH: number }
  | { type: 'inject_hazard'; zoneId: string; level?: DangerLevel }
  | { type: 'clear_hazard'; zoneId: string }
  | {
      type: 'create_request';
      campId: string;
      items: Partial<StockInventory>;
      priority: RequestPriority;
      note?: string;
    }
  | {
      type: 'resolve_override';
      overrideId: string;
      resolution: 'approved' | 'rejected' | 'held';
    };

export interface AppConfig {
  mapsKey?: string;
  mapProvider: 'google' | 'leaflet' | 'auto';
  modes: AppMode[];
  flags?: Record<string, boolean>;
  version?: string;
}

export interface ScenarioMeta {
  id: string;
  name: string;
  description: string;
  durationSimS: number;
}
