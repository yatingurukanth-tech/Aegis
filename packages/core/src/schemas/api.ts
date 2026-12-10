import { z } from 'zod';
import {
  AppModeSchema,
  DangerLevelSchema,
  DecisionProviderSchema,
  RequestPrioritySchema,
  SimSpeedSchema,
  StormPhaseSchema,
  SupplyItemsSchema,
  VehicleStateSchema,
} from './domain.js';
import { AgentEventSchema, BudgetSnapshotSchema } from './events.js';
import { LatLngSchema } from './geo.js';
import { WorldSnapshotSchema } from './world.js';

export const ErrorCodeSchema = z.enum([
  'BAD_REQUEST',
  'VALIDATION_ERROR',
  'NOT_FOUND',
  'SESSION_NOT_FOUND',
  'DEMO_ONLY_COMMAND',
  'RATE_LIMITED',
  'PAYLOAD_TOO_LARGE',
  'CONFLICT',
  'UPSTREAM_ERROR',
  'INTERNAL_ERROR',
]);
export type ErrorCode = z.infer<typeof ErrorCodeSchema>;

export const ApiErrorEnvelopeSchema = z.object({
  error: z.object({
    code: ErrorCodeSchema,
    message: z.string().min(1),
    requestId: z.string().min(1),
    details: z.unknown().optional(),
  }),
});
export type ApiErrorEnvelope = z.infer<typeof ApiErrorEnvelopeSchema>;

export const OverrideResolutionSchema = z.enum(['approved', 'rejected', 'held']);
export type OverrideResolution = z.infer<typeof OverrideResolutionSchema>;

export const CommandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('pause') }),
  z.object({ type: z.literal('resume') }),
  z.object({ type: z.literal('speed'), speed: SimSpeedSchema }),
  z.object({
    type: z.literal('reset'),
    scenarioId: z.string().min(1).optional(),
    seed: z.number().int().optional(),
  }),
  z.object({
    type: z.literal('set_rain'),
    rainMmH: z.number().finite().min(0).max(500).nullable(),
  }),
  z.object({
    type: z.literal('inject_hazard'),
    zoneId: z.string().min(1),
    level: DangerLevelSchema.optional(),
  }),
  z.object({
    type: z.literal('clear_hazard'),
    zoneId: z.string().min(1),
  }),
  z.object({
    type: z.literal('create_request'),
    campId: z.string().min(1),
    items: SupplyItemsSchema,
    priority: RequestPrioritySchema,
    note: z.string().max(280).optional(),
  }),
  z.object({
    type: z.literal('resolve_override'),
    overrideId: z.string().min(1),
    resolution: OverrideResolutionSchema,
    resolvedBy: z.string().min(1).optional(),
  }),
]);
export type Command = z.infer<typeof CommandSchema>;

export const DEMO_ONLY_COMMAND_TYPES = [
  'pause',
  'resume',
  'speed',
  'reset',
  'set_rain',
  'inject_hazard',
  'clear_hazard',
] as const satisfies readonly Command['type'][];

const DEMO_ONLY_COMMAND_SET: ReadonlySet<Command['type']> = new Set(DEMO_ONLY_COMMAND_TYPES);

export function isDemoOnlyCommand(cmd: Command): boolean {
  return DEMO_ONLY_COMMAND_SET.has(cmd.type);
}

export const SseTickVehicleSchema = z.object({
  id: z.string().min(1),
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
  heading: z.number().finite().min(0).max(360).optional(),
  state: VehicleStateSchema,
  progressM: z.number().finite().nonnegative(),
  routeId: z.string().min(1).optional(),
});
export type SseTickVehicle = z.infer<typeof SseTickVehicleSchema>;

export const SseTickZoneSchema = z.object({
  id: z.string().min(1),
  danger: DangerLevelSchema,
  closure: z.boolean(),
  rainMmH: z.number().finite().nonnegative().optional(),
  dischargeRatio: z.number().finite().nonnegative().optional(),
  source: DecisionProviderSchema.optional(),
});
export type SseTickZone = z.infer<typeof SseTickZoneSchema>;

export const SseTickPayloadSchema = z.object({
  seq: z.number().int().nonnegative(),
  simTime: z.number().finite().nonnegative(),
  paused: z.boolean().optional(),
  speed: SimSpeedSchema.optional(),
  stormPhase: StormPhaseSchema.optional(),
  vehicles: z.array(SseTickVehicleSchema),
  zones: z.array(SseTickZoneSchema),
});
export type SseTickPayload = z.infer<typeof SseTickPayloadSchema>;

export const SseEventSchema = z.discriminatedUnion('event', [
  z.object({
    event: z.literal('snapshot'),
    id: z.string().min(1).optional(),
    data: WorldSnapshotSchema,
  }),
  z.object({
    event: z.literal('tick'),
    id: z.string().min(1).optional(),
    data: SseTickPayloadSchema,
  }),
  z.object({
    event: z.literal('agent_event'),
    id: z.string().min(1).optional(),
    data: AgentEventSchema,
  }),
  z.object({
    event: z.literal('budget'),
    id: z.string().min(1).optional(),
    data: BudgetSnapshotSchema,
  }),
]);
export type SseEvent = z.infer<typeof SseEventSchema>;

export const CreateSessionRequestSchema = z.object({
  mode: AppModeSchema,
  scenarioId: z.string().min(1).optional(),
  seed: z.number().int().optional(),
});
export type CreateSessionRequest = z.infer<typeof CreateSessionRequestSchema>;

export const CreateSessionResponseSchema = z.object({
  sessionId: z.string().min(1),
  mode: AppModeSchema,
  scenarioId: z.string().min(1).optional(),
  seed: z.number().int(),
  snapshot: WorldSnapshotSchema.optional(),
});
export type CreateSessionResponse = z.infer<typeof CreateSessionResponseSchema>;

export const MapProviderSchema = z.enum(['google', 'leaflet', 'auto']);
export type MapProvider = z.infer<typeof MapProviderSchema>;

export const AppConfigResponseSchema = z.object({
  mapsKey: z.string().min(1).optional(),
  mapProvider: MapProviderSchema,
  modes: z.array(AppModeSchema).min(1),
  flags: z.record(z.string(), z.boolean()).optional(),
  version: z.string().min(1),
});
export type AppConfigResponse = z.infer<typeof AppConfigResponseSchema>;

export const ScenarioMetaSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string().min(1),
  durationSimS: z.number().finite().positive(),
  mode: AppModeSchema.optional(),
});
export type ScenarioMeta = z.infer<typeof ScenarioMetaSchema>;

export const FieldReportRequestSchema = z.object({
  sessionId: z.string().min(1).optional(),
  zoneId: z.string().min(1).optional(),
  loc: LatLngSchema.optional(),
  text: z.string().min(1).max(280),
});
export type FieldReportRequest = z.infer<typeof FieldReportRequestSchema>;
