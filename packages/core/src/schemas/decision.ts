import { z } from 'zod';
import { DecisionProviderSchema } from './domain.js';
import { AgentRoleIdSchema } from './events.js';

const ProbabilitySchema = z.number().finite().min(0).max(1);

export const ClefQuestionIdSchema = z.string().regex(/^[A-Za-z0-9_.-]{1,100}$/);
export type ClefQuestionId = z.infer<typeof ClefQuestionIdSchema>;

export const NoulQuestionSchema = z.object({
  type: z.literal('noul'),
  instructions: z.string().min(1),
});

export const ChoiceQuestionSchema = z.object({
  type: z.literal('choice'),
  instructions: z.string().min(1),
  criteria: z.record(z.string().min(1), z.string().min(1)),
});

export const ScoreQuestionSchema = z.object({
  type: z.literal('score'),
  instructions: z.string().min(1),
  criteria: z.array(z.string().min(1)).min(2),
});

export const QuestionSpecSchema = z.discriminatedUnion('type', [
  NoulQuestionSchema,
  ChoiceQuestionSchema,
  ScoreQuestionSchema,
]);
export type QuestionSpec = z.infer<typeof QuestionSpecSchema>;

export const NoulAnswerSchema = z.object({
  type: z.literal('noul'),
  p: ProbabilitySchema,
  confidence: ProbabilitySchema,
});

export const ChoiceAnswerSchema = z.object({
  type: z.literal('choice'),
  top: z.string().min(1),
  probs: z.record(z.string().min(1), ProbabilitySchema),
  confidence: ProbabilitySchema,
});

export const ScoreAnswerSchema = z.object({
  type: z.literal('score'),
  level: z.number().finite().nonnegative(),
  probs: z.array(ProbabilitySchema).min(1),
  confidence: ProbabilitySchema,
});

export const AnswerSchema = z.discriminatedUnion('type', [
  NoulAnswerSchema,
  ChoiceAnswerSchema,
  ScoreAnswerSchema,
]);
export type Answer = z.infer<typeof AnswerSchema>;

export const DecisionPurposeSchema = z.enum([
  'sentinel',
  'broker',
  'navigator',
  'commander',
  'field_report',
]);
export type DecisionPurpose = z.infer<typeof DecisionPurposeSchema>;

export const DecisionUsageSchema = z.object({
  inputTokens: z.number().int().nonnegative().optional(),
  neurons: z.number().finite().nonnegative().optional(),
});
export type DecisionUsage = z.infer<typeof DecisionUsageSchema>;

export const DecisionRequestPayloadSchema = z.object({
  purpose: DecisionPurposeSchema,
  state: z.unknown(),
  questions: z
    .record(ClefQuestionIdSchema, QuestionSpecSchema)
    .refine((obj) => Object.keys(obj).length >= 1 && Object.keys(obj).length <= 64, {
      message: 'questions must contain between 1 and 64 entries',
    }),
  safeDefaults: z.record(ClefQuestionIdSchema, z.unknown()),
  highStakes: z.boolean().optional(),
  sessionId: z.string().min(1).optional(),
});
export type DecisionRequestPayload = z.infer<typeof DecisionRequestPayloadSchema>;

export interface DecisionRequest {
  purpose: DecisionPurpose;
  state: unknown;
  questions: Record<string, QuestionSpec>;
  safeDefaults: Record<string, unknown>;
  rules?: () => Record<string, Answer>;
  highStakes?: boolean;
  sessionId?: string;
}

export const DecisionResultSchema = z.object({
  id: z.string().min(1),
  provider: DecisionProviderSchema,
  answers: z.record(z.string().min(1), AnswerSchema),
  lowConfidence: z.array(z.string().min(1)),
  escalatedFrom: z.array(z.string().min(1)).optional(),
  cached: z.boolean(),
  latencyMs: z.number().finite().nonnegative(),
  usage: DecisionUsageSchema.optional(),
});
export type DecisionResult = z.infer<typeof DecisionResultSchema>;

export const DecisionRecordSchema = z.object({
  id: z.string().min(1),
  purpose: DecisionPurposeSchema,
  stateHash: z.string().min(1),
  ladder: z.array(DecisionProviderSchema).min(1),
  provider: DecisionProviderSchema,
  answers: z.record(z.string().min(1), AnswerSchema),
  rulesBaseline: z.record(z.string().min(1), AnswerSchema).optional(),
  lowConfidence: z.array(z.string().min(1)),
  escalatedFrom: z.array(z.string().min(1)).optional(),
  cached: z.boolean(),
  latencyMs: z.number().finite().nonnegative(),
  usage: DecisionUsageSchema.optional(),
  simTime: z.number().finite().nonnegative().optional(),
});
export type DecisionRecord = z.infer<typeof DecisionRecordSchema>;

export const OverrideStatusSchema = z.enum(['pending', 'approved', 'rejected', 'held']);
export type OverrideStatus = z.infer<typeof OverrideStatusSchema>;

export const OverrideItemSchema = z.object({
  id: z.string().min(1),
  decisionId: z.string().min(1),
  questionId: z.string().min(1),
  agent: AgentRoleIdSchema.optional(),
  summary: z.string().optional(),
  context: z.string().min(1),
  options: z.array(z.string().min(1)).min(1),
  probs: z.record(z.string().min(1), ProbabilitySchema).optional(),
  safeDefault: z.string().min(1),
  status: OverrideStatusSchema,
  createdSim: z.number().finite().nonnegative().optional(),
  resolvedSim: z.number().finite().nonnegative().optional(),
  resolvedBy: z.string().min(1).optional(),
});
export type OverrideItem = z.infer<typeof OverrideItemSchema>;

export const BriefSourceSchema = z.enum(['gemini-4-hydrogen', 'template']);
export type BriefSource = z.infer<typeof BriefSourceSchema>;

export const SituationBriefSchema = z.object({
  headline: z.string().min(1),
  bullets: z.array(z.string().min(1)).max(5),
  risks: z.array(z.string().min(1)).max(3),
  nextActions: z.array(z.string().min(1)).max(3),
  generatedSim: z.number().finite().nonnegative().optional(),
  source: BriefSourceSchema.optional(),
});
export type SituationBrief = z.infer<typeof SituationBriefSchema>;
