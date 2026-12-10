import { z } from 'zod';
import { EncodedPolylineSchema, LatLngSchema, PolygonSchema } from './geo.js';

export const AppModeSchema = z.enum(['demo', 'live']);
export type AppMode = z.infer<typeof AppModeSchema>;

export const SimSpeedSchema = z.union([z.literal(1), z.literal(2), z.literal(4)]);
export type SimSpeed = z.infer<typeof SimSpeedSchema>;

export const SupplyItemSchema = z.enum(['water_l', 'food_kits', 'med_kits', 'generators']);
export type SupplyItem = z.infer<typeof SupplyItemSchema>;

export const SupplyStockSchema = z.object({
  water_l: z.number().finite().nonnegative(),
  food_kits: z.number().int().nonnegative(),
  med_kits: z.number().int().nonnegative(),
  generators: z.number().int().nonnegative(),
});
export type SupplyStock = z.infer<typeof SupplyStockSchema>;

export const SupplyItemsSchema = SupplyStockSchema.partial();
export type SupplyItems = z.infer<typeof SupplyItemsSchema>;

export const ZoneKindSchema = z.enum(['river', 'lake', 'underpass', 'nala', 'lowlying']);
export type ZoneKind = z.infer<typeof ZoneKindSchema>;

export const DangerLevelSchema = z.union([
  z.literal(0),
  z.literal(1),
  z.literal(2),
  z.literal(3),
  z.literal(4),
]);
export type DangerLevel = z.infer<typeof DangerLevelSchema>;

export const RainTrendSchema = z.enum(['rising', 'steady', 'falling']);
export type RainTrend = z.infer<typeof RainTrendSchema>;

export const StormPhaseSchema = z.enum(['calm', 'building', 'peak', 'receding']);
export type StormPhase = z.infer<typeof StormPhaseSchema>;

export const DecisionProviderSchema = z.enum([
  'clef-flash',
  'clef',
  'gemini-decision-1',
  'rules',
  'recorded',
]);
export type DecisionProvider = z.infer<typeof DecisionProviderSchema>;

export const ZoneSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  kind: ZoneKindSchema,
  center: LatLngSchema,
  radiusM: z.number().finite().positive(),
  polygon: PolygonSchema,
  cellId: z.string().min(1),
  vulnerability: z.union([z.literal(0), z.literal(1)]),
  illustrative: z.boolean().optional(),
});
export type Zone = z.infer<typeof ZoneSchema>;

export const ZoneStateSchema = z.object({
  zoneId: z.string().min(1),
  rainMmH: z.number().finite().nonnegative(),
  rain3hMm: z.number().finite().nonnegative(),
  rain24hMm: z.number().finite().nonnegative(),
  windKph: z.number().finite().nonnegative(),
  dischargeRatio: z.number().finite().nonnegative().optional(),
  danger: DangerLevelSchema,
  dangerProbs: z.array(z.number().finite().min(0).max(1)).min(1).optional(),
  closure: z.boolean(),
  closureP: z.number().finite().min(0).max(1).optional(),
  rainTrend: RainTrendSchema.optional(),
  source: DecisionProviderSchema,
  updatedSim: z.number().finite().nonnegative(),
});
export type ZoneState = z.infer<typeof ZoneStateSchema>;

export const HazardSchema = z.object({
  id: z.string().min(1),
  zoneId: z.string().min(1),
  polygon: PolygonSchema,
  level: DangerLevelSchema,
  activatedSim: z.number().finite().nonnegative(),
  clearedSim: z.number().finite().nonnegative().optional(),
  manual: z.boolean().optional(),
});
export type Hazard = z.infer<typeof HazardSchema>;

export const WeatherCellSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  loc: LatLngSchema,
  illustrative: z.boolean().optional(),
});
export type WeatherCell = z.infer<typeof WeatherCellSchema>;

export const HourlyWeatherPointSchema = z.object({
  time: z.string().min(1),
  rainMmH: z.number().finite().nonnegative(),
  precipProb: z.number().finite().min(0).max(100).optional(),
  windKph: z.number().finite().nonnegative().optional(),
});
export type HourlyWeatherPoint = z.infer<typeof HourlyWeatherPointSchema>;

export const WeatherCellObsSchema = z.object({
  cellId: z.string().min(1),
  rainMmH: z.number().finite().nonnegative(),
  rainNext3hMm: z.number().finite().nonnegative(),
  rain24hMm: z.number().finite().nonnegative(),
  windKph: z.number().finite().nonnegative(),
  windGustsKph: z.number().finite().nonnegative().optional(),
  rainTrend: RainTrendSchema,
  observedAt: z.string().min(1),
  hourlyForecast: z.array(HourlyWeatherPointSchema).optional(),
  stale: z.boolean().optional(),
});
export type WeatherCellObs = z.infer<typeof WeatherCellObsSchema>;

export const RiverDailyPointSchema = z.object({
  date: z.string().min(1),
  dischargeM3s: z.number().finite().nonnegative(),
});
export type RiverDailyPoint = z.infer<typeof RiverDailyPointSchema>;

export const RiverObsSchema = z.object({
  stationId: z.string().min(1),
  loc: LatLngSchema.optional(),
  dischargeM3s: z.number().finite().nonnegative(),
  baselineMedianM3s: z.number().finite().nonnegative(),
  dischargeRatio: z.number().finite().nonnegative(),
  dailySeries: z.array(RiverDailyPointSchema).optional(),
  observedAt: z.string().min(1).optional(),
  stale: z.boolean().optional(),
});
export type RiverObs = z.infer<typeof RiverObsSchema>;

export const DepotSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  loc: LatLngSchema,
  stock: SupplyStockSchema,
  reserved: SupplyItemsSchema.optional(),
  illustrative: z.boolean().optional(),
});
export type Depot = z.infer<typeof DepotSchema>;

export const CampSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  loc: LatLngSchema,
  population: z.number().int().nonnegative().optional(),
  illustrative: z.boolean().optional(),
});
export type Camp = z.infer<typeof CampSchema>;

export const RequestPrioritySchema = z.enum(['low', 'normal', 'high', 'critical']);
export type RequestPriority = z.infer<typeof RequestPrioritySchema>;

export const ReliefRequestStatusSchema = z.enum([
  'pending',
  'planned',
  'dispatched',
  'delivered',
  'backordered',
  'rejected',
]);
export type ReliefRequestStatus = z.infer<typeof ReliefRequestStatusSchema>;

export const ReliefRequestSchema = z.object({
  id: z.string().min(1),
  campId: z.string().min(1),
  items: SupplyItemsSchema,
  priority: RequestPrioritySchema,
  note: z.string().max(280).optional(),
  createdSim: z.number().finite().nonnegative(),
  status: ReliefRequestStatusSchema.optional(),
});
export type ReliefRequest = z.infer<typeof ReliefRequestSchema>;

export const PurchaseOrderLineSchema = z.object({
  depotId: z.string().min(1),
  item: SupplyItemSchema,
  qty: z.number().finite().positive(),
});
export type PurchaseOrderLine = z.infer<typeof PurchaseOrderLineSchema>;

export const PurchaseOrderStatusSchema = z.enum([
  'planned',
  'approved',
  'dispatched',
  'delivered',
  'backordered',
  'held',
  'rejected',
]);
export type PurchaseOrderStatus = z.infer<typeof PurchaseOrderStatusSchema>;

export const PurchaseOrderSchema = z.object({
  id: z.string().min(1),
  requestId: z.string().min(1),
  campId: z.string().min(1).optional(),
  lines: z.array(PurchaseOrderLineSchema),
  shortfall: SupplyItemsSchema,
  rationale: z.string(),
  decisionId: z.string().min(1),
  planId: z.string().min(1).optional(),
  etaMin: z.number().finite().nonnegative().optional(),
  fillPct: z.number().finite().min(0).max(100).optional(),
  status: PurchaseOrderStatusSchema.optional(),
});
export type PurchaseOrder = z.infer<typeof PurchaseOrderSchema>;

export const VehicleTypeSchema = z.enum(['tanker', 'truck', 'medvan', 'generator']);
export type VehicleType = z.infer<typeof VehicleTypeSchema>;

export const VehicleStateSchema = z.enum([
  'idle',
  'loading',
  'enroute',
  'holding',
  'delivered',
  'returning',
]);
export type VehicleState = z.infer<typeof VehicleStateSchema>;

export const VehicleSchema = z.object({
  id: z.string().min(1),
  type: VehicleTypeSchema,
  capacity: SupplyItemsSchema,
  homeDepotId: z.string().min(1),
  loc: LatLngSchema,
  state: VehicleStateSchema,
  routeId: z.string().min(1).optional(),
  progressM: z.number().finite().nonnegative(),
  cargo: SupplyItemsSchema,
  heading: z.number().finite().min(0).max(360).optional(),
  orderId: z.string().min(1).optional(),
  targetCampId: z.string().min(1).optional(),
  speedKph: z.number().finite().nonnegative().optional(),
  illustrative: z.boolean().optional(),
});
export type Vehicle = z.infer<typeof VehicleSchema>;

export const RouteVariantSchema = z.enum(['baseline', 'detour']);
export type RouteVariant = z.infer<typeof RouteVariantSchema>;

export const RouteSourceSchema = z.enum(['baked', 'google', 'osrm', 'fallback']);
export type RouteSource = z.infer<typeof RouteSourceSchema>;

export const RoutePlanSchema = z.object({
  id: z.string().min(1),
  vehicleId: z.string().min(1).optional(),
  fromId: z.string().min(1),
  toId: z.string().min(1),
  polyline: EncodedPolylineSchema,
  distanceM: z.number().finite().nonnegative(),
  durationS: z.number().finite().nonnegative(),
  variant: RouteVariantSchema,
  source: RouteSourceSchema,
  hazardsHit: z.array(z.string().min(1)),
  reason: z.string().optional(),
});
export type RoutePlan = z.infer<typeof RoutePlanSchema>;
