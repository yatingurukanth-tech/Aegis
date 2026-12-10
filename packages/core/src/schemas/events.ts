import { z } from 'zod';
import { DecisionProviderSchema } from './domain.js';

export const AgentRoleIdSchema = z.enum(['sentinel', 'broker', 'navigator', 'commander']);
export type AgentRoleId = z.infer<typeof AgentRoleIdSchema>;

export const AgentIdSchema = z.enum([
  'sentinel',
  'broker',
  'navigator',
  'commander',
  'system',
  'human',
]);
export type AgentId = z.infer<typeof AgentIdSchema>;

export const AgentStatusSchema = z.enum([
  'idle',
  'evaluating',
  'acting',
  'waiting_override',
  'error',
]);
export type AgentStatus = z.infer<typeof AgentStatusSchema>;

export const AgentCardStateSchema = z.object({
  id: AgentRoleIdSchema,
  name: z.string().min(1),
  status: AgentStatusSchema,
  lastSummary: z.string().optional(),
  lastDecisionId: z.string().min(1).optional(),
  lastProvider: DecisionProviderSchema.optional(),
  lastCached: z.boolean().optional(),
  lastLatencyMs: z.number().finite().nonnegative().optional(),
  lastConfidence: z.number().finite().min(0).max(1).optional(),
  updatedSim: z.number().finite().nonnegative().optional(),
});
export type AgentCardState = z.infer<typeof AgentCardStateSchema>;

export const AgentEventTypeSchema = z.enum([
  'weather.updated',
  'hazard.activated',
  'hazard.cleared',
  'order.requested',
  'order.planned',
  'dispatch.released',
  'vehicle.assigned',
  'route.blocked',
  'route.replanned',
  'vehicle.held',
  'vehicle.resumed',
  'delivery.completed',
  'override.requested',
  'override.resolved',
  'agent.handoff',
  'agent.error',
  'brief.generated',
  'budget.updated',
]);
export type AgentEventType = z.infer<typeof AgentEventTypeSchema>;

export const AgentEventSchema = z.object({
  id: z.string().min(1),
  seq: z.number().int().nonnegative(),
  simTime: z.number().finite().nonnegative(),
  agent: AgentIdSchema,
  type: AgentEventTypeSchema,
  summary: z.string().min(1),
  parentId: z.string().min(1).optional(),
  payload: z.record(z.string(), z.unknown()),
  decisionId: z.string().min(1).optional(),
});
export type AgentEvent = z.infer<typeof AgentEventSchema>;

export const HandoffPayloadSchema = z.object({
  from: AgentIdSchema,
  to: AgentIdSchema,
  reason: z.string().min(1),
  entityId: z.string().min(1).optional(),
});
export type HandoffPayload = z.infer<typeof HandoffPayloadSchema>;

export const BudgetSnapshotSchema = z.object({
  cfNeuronsUsed: z.number().finite().nonnegative(),
  cfNeuronsCap: z.number().finite().nonnegative(),
  cfRemainingPct: z.number().finite().min(0).max(100),
  geminiDecisionsUsed: z.number().int().nonnegative(),
  geminiDecisionsCap: z.number().int().nonnegative(),
  hydrogenCallsUsed: z.number().int().nonnegative(),
  hydrogenCallsCap: z.number().int().nonnegative(),
  mapsCallsUsed: z.number().int().nonnegative(),
  mapsCallsCap: z.number().int().nonnegative(),
  sessionDecisionsUsed: z.number().int().nonnegative().optional(),
  sessionDecisionsCap: z.number().int().nonnegative().optional(),
  updatedAt: z.string().min(1),
});
export type BudgetSnapshot = z.infer<typeof BudgetSnapshotSchema>;

export const KpiMetricsSchema = z.object({
  requestsTotal: z.number().int().nonnegative(),
  ordersDelivered: z.number().int().nonnegative(),
  reroutesCount: z.number().int().nonnegative(),
  overridesTriggered: z.number().int().nonnegative(),
  overridesResolved: z.number().int().nonnegative(),
  hazardExposureSeconds: z.number().finite().nonnegative(),
  splitOrdersCount: z.number().int().nonnegative(),
});
export type KpiMetrics = z.infer<typeof KpiMetricsSchema>;
