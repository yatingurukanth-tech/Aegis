import { createHash } from 'node:crypto';
import { z } from 'zod';

export const HYDROGEN_MODEL = 'gemini-4-hydrogen' as const;
export const HYDROGEN_ENDPOINT =
  'https://generativelanguage.googleapis.com/v1beta/interactions' as const;
export const HYDROGEN_DEFAULT_THINKING_LEVEL = 'low' as const;
export const HYDROGEN_DEFAULT_MAX_OUTPUT_TOKENS = 1024 as const;
export const HYDROGEN_DEFAULT_TIMEOUT_MS = 6000 as const;
export const HYDROGEN_DEFAULT_MAX_CALLS_PER_SESSION = 20 as const;
export const HYDROGEN_DEFAULT_MAX_CACHE_ENTRIES = 500 as const;

export const HYDROGEN_MAX_HEADLINE_LEN = 140 as const;
export const HYDROGEN_MAX_ITEM_LEN = 200 as const;
export const HYDROGEN_MAX_RATIONALE_LEN = 280 as const;
export const HYDROGEN_MAX_BULLETS = 5 as const;
export const HYDROGEN_MAX_RISKS = 3 as const;
export const HYDROGEN_MAX_NEXT_ACTIONS = 3 as const;

const DEFAULT_SESSION_KEY = '__default__';
const MAX_TRACKED_SESSIONS = 1000;

export type HydrogenSource = 'gemini-4-hydrogen' | 'template' | 'cached';

export interface HydrogenLogger {
  debug?(message: string, meta?: Record<string, unknown>): void;
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
}

export interface HydrogenBudgetContext {
  sessionId?: string;
  operation: 'brief' | 'po_rationale';
  estimatedCalls?: number;
}

export interface HydrogenBudgetHook {
  canSpend(ctx?: HydrogenBudgetContext): boolean | Promise<boolean>;
  record(
    ctx?: HydrogenBudgetContext & {
      cached?: boolean;
      inputChars?: number;
      outputChars?: number;
    },
  ): void | Promise<void>;
}

export interface HydrogenClientOptions {
  apiKey?: string;
  endpoint?: string;
  model?: string;
  timeoutMs?: number;
  maxCallsPerSession?: number;
  maxCacheEntries?: number;
  fetchImpl?: typeof fetch;
  logger?: HydrogenLogger;
  budgetHook?: HydrogenBudgetHook;
}

export interface ActiveHazardSummary {
  zoneId: string;
  level: number;
}

export interface BriefInput {
  mode: 'demo' | 'live';
  simTimeLabel?: string;
  activeHazards: ActiveHazardSummary[];
  pendingOrders: number;
  activeDeliveries: number;
  completedDeliveries: number;
  pendingOverrides: number;
  topRisk?: string;
  weatherSummary?: string;
}

export interface BriefResult {
  headline: string;
  bullets: string[];
  risks: string[];
  nextActions: string[];
  source: HydrogenSource;
  cached: boolean;
  latencyMs: number;
}

export interface PoRationaleLine {
  depotId: string;
  item: string;
  qty: number;
}

export interface PoRationaleInput {
  requestId: string;
  campName: string;
  priority: string;
  lines: PoRationaleLine[];
  shortfallCount: number;
  hazardExposure: string;
  etaMin: number;
}

export interface PoRationaleResult {
  rationale: string;
  structured: HydrogenTextOutput;
  source: HydrogenSource;
  cached: boolean;
  latencyMs: number;
}

export const HYDROGEN_OUTPUT_JSON_SCHEMA = {
  type: 'object',
  properties: {
    headline: {
      type: 'string',
      description: 'Single plain-text operational headline, max 140 characters.',
    },
    bullets: {
      type: 'array',
      items: { type: 'string' },
      maxItems: HYDROGEN_MAX_BULLETS,
      description: 'Up to 5 concise plain-text bullet points, each max 200 characters.',
    },
    risks: {
      type: 'array',
      items: { type: 'string' },
      maxItems: HYDROGEN_MAX_RISKS,
      description: 'Up to 3 plain-text operational risks, each max 200 characters.',
    },
    nextActions: {
      type: 'array',
      items: { type: 'string' },
      maxItems: HYDROGEN_MAX_NEXT_ACTIONS,
      description: 'Up to 3 plain-text next actions, each max 200 characters.',
    },
  },
  required: ['headline', 'bullets', 'risks', 'nextActions'],
  additionalProperties: false,
} as const;

function stripControlChars(value: string): string {
  let out = '';
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code === 0x09 || code === 0x0a || code === 0x0d) {
      out += ' ';
    } else if (code <= 0x1f || code === 0x7f) {
      continue;
    } else {
      out += value.charAt(i);
    }
  }
  return out;
}

function stripHtmlTags(value: string): string {
  let cleaned = value
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ');
  let prev = '';
  while (cleaned !== prev) {
    prev = cleaned;
    cleaned = cleaned.replace(/<[^>]*>/g, ' ');
  }
  return cleaned;
}

function clampString(value: string, maxLen: number): string {
  if (maxLen <= 0) {
    return '';
  }
  if (value.length <= maxLen) {
    return value;
  }
  let sliced = value.slice(0, maxLen).trimEnd();
  if (sliced.length > 0) {
    const lastCode = sliced.charCodeAt(sliced.length - 1);
    if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
      sliced = sliced.slice(0, -1).trimEnd();
    }
  }
  return sliced;
}

export function sanitizePlainText(value: string, maxLen?: number): string {
  const withoutTags = stripHtmlTags(value);
  const withoutControls = stripControlChars(withoutTags);
  const collapsed = withoutControls.replace(/\s+/g, ' ').trim();
  if (maxLen === undefined) {
    return collapsed;
  }
  return clampString(collapsed, maxLen);
}

function sanitizeList(items: readonly string[], maxItems: number, maxLen: number): string[] {
  const result: string[] = [];
  for (const item of items) {
    if (result.length >= maxItems) {
      break;
    }
    const clean = sanitizePlainText(item, maxLen);
    if (clean.length > 0) {
      result.push(clean);
    }
  }
  return result;
}

const RawHydrogenTextOutputSchema = z.object({
  headline: z.string(),
  bullets: z.array(z.string()),
  risks: z.array(z.string()),
  nextActions: z.array(z.string()),
});

export const HydrogenTextOutputSchema = RawHydrogenTextOutputSchema.transform((raw) => ({
  headline: sanitizePlainText(raw.headline, HYDROGEN_MAX_HEADLINE_LEN),
  bullets: sanitizeList(raw.bullets, HYDROGEN_MAX_BULLETS, HYDROGEN_MAX_ITEM_LEN),
  risks: sanitizeList(raw.risks, HYDROGEN_MAX_RISKS, HYDROGEN_MAX_ITEM_LEN),
  nextActions: sanitizeList(raw.nextActions, HYDROGEN_MAX_NEXT_ACTIONS, HYDROGEN_MAX_ITEM_LEN),
})).refine((val) => val.headline.length > 0, {
  message: 'headline must be non-empty after plain-text sanitization',
});

export type HydrogenTextOutput = z.infer<typeof HydrogenTextOutputSchema>;

function finiteNumber(value: number, fallback = 0): number {
  return Number.isFinite(value) ? value : fallback;
}

function roundOneDecimal(value: number): number {
  const safe = finiteNumber(value, 0);
  const rounded = Math.round(safe * 10) / 10;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function normalizeForHash(value: unknown): unknown {
  if (typeof value === 'number') {
    return roundOneDecimal(value);
  }
  if (typeof value === 'string' || typeof value === 'boolean' || value === null) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => normalizeForHash(item));
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      const prop = record[key];
      if (prop !== undefined) {
        sorted[key] = normalizeForHash(prop);
      }
    }
    return sorted;
  }
  return null;
}

export function hashHydrogenInput(kind: 'brief' | 'po_rationale', input: unknown): string {
  const canonical = JSON.stringify({
    kind,
    input: normalizeForHash(input),
  });
  return createHash('sha256').update(canonical).digest('hex');
}

function sanitizeBriefInput(input: BriefInput): BriefInput {
  const simTimeLabel =
    input.simTimeLabel !== undefined ? sanitizePlainText(input.simTimeLabel, 64) : undefined;
  const topRisk = input.topRisk !== undefined ? sanitizePlainText(input.topRisk, 200) : undefined;
  const weatherSummary =
    input.weatherSummary !== undefined ? sanitizePlainText(input.weatherSummary, 200) : undefined;

  return {
    mode: input.mode,
    ...(simTimeLabel ? { simTimeLabel } : {}),
    activeHazards: input.activeHazards.map((h) => ({
      zoneId: sanitizePlainText(h.zoneId, 64) || 'unknown-zone',
      level: Math.max(0, Math.min(4, finiteNumber(h.level, 0))),
    })),
    pendingOrders: Math.max(0, Math.round(finiteNumber(input.pendingOrders, 0))),
    activeDeliveries: Math.max(0, Math.round(finiteNumber(input.activeDeliveries, 0))),
    completedDeliveries: Math.max(0, Math.round(finiteNumber(input.completedDeliveries, 0))),
    pendingOverrides: Math.max(0, Math.round(finiteNumber(input.pendingOverrides, 0))),
    ...(topRisk ? { topRisk } : {}),
    ...(weatherSummary ? { weatherSummary } : {}),
  };
}

function sanitizePoRationaleInput(input: PoRationaleInput): PoRationaleInput {
  return {
    requestId: sanitizePlainText(input.requestId, 64) || 'req-unknown',
    campName: sanitizePlainText(input.campName, 100) || 'Relief Camp',
    priority: sanitizePlainText(input.priority, 32) || 'normal',
    lines: input.lines.map((line) => ({
      depotId: sanitizePlainText(line.depotId, 64) || 'depot-unknown',
      item: sanitizePlainText(line.item, 64) || 'supplies',
      qty: Math.max(0, roundOneDecimal(line.qty)),
    })),
    shortfallCount: Math.max(0, Math.round(finiteNumber(input.shortfallCount, 0))),
    hazardExposure: sanitizePlainText(input.hazardExposure, 48) || 'unknown',
    etaMin: Math.max(0, roundOneDecimal(input.etaMin)),
  };
}

function buildBriefPrompt(input: BriefInput): string {
  return [
    'You are the AEGIS SWARM situation brief generator for Hyderabad flood response.',
    'Produce strict JSON matching the schema from the operational telemetry below.',
    'Constraints: plain text only (no HTML, no markdown). headline <= 140 chars; bullets <= 5 items (<= 200 chars each); risks <= 3 items (<= 200 chars each); nextActions <= 3 items (<= 200 chars each).',
    'Telemetry:',
    JSON.stringify(input),
  ].join('\n');
}

function buildPoRationalePrompt(input: PoRationaleInput): string {
  return [
    'You are the AEGIS SWARM purchase-order rationale writer for Hyderabad flood relief logistics.',
    'Produce strict JSON matching the schema explaining the depot allocation, ETA, shortfalls, and corridor hazard exposure.',
    'Constraints: plain text only (no HTML, no markdown). headline <= 140 chars; bullets <= 5 items (<= 200 chars each); risks <= 3 items (<= 200 chars each); nextActions <= 3 items (<= 200 chars each).',
    'Order Plan:',
    JSON.stringify(input),
  ].join('\n');
}

function buildTemplateBrief(input: BriefInput): HydrogenTextOutput {
  const modeLabel = input.mode === 'live' ? 'LIVE' : 'DEMO';
  const timeSuffix = input.simTimeLabel ? ` ${input.simTimeLabel}` : '';
  const hazardCount = input.activeHazards.length;
  const peakLevel = input.activeHazards.reduce(
    (max, h) => (h.level > max ? Math.round(h.level) : max),
    0,
  );
  const topZones = input.activeHazards
    .slice()
    .sort((a, b) => b.level - a.level)
    .slice(0, 4)
    .map((h) => `${h.zoneId} (L${String(Math.round(h.level))})`)
    .join(', ');

  const rawHeadline =
    hazardCount > 0
      ? `[${modeLabel}${timeSuffix}] ${String(hazardCount)} active flood hazard${hazardCount === 1 ? '' : 's'} (peak L${String(peakLevel)}); ${String(input.activeDeliveries)} en route, ${String(input.pendingOrders)} pending`
      : `[${modeLabel}${timeSuffix}] Standby ops: ${String(input.activeDeliveries)} active, ${String(input.completedDeliveries)} completed, ${String(input.pendingOrders)} pending`;

  const rawBullets: string[] = [
    `Mode: ${input.mode}${input.simTimeLabel ? ` (${input.simTimeLabel})` : ''}. Orders pending: ${String(input.pendingOrders)}, active deliveries: ${String(input.activeDeliveries)}, completed: ${String(input.completedDeliveries)}.`,
  ];
  if (hazardCount > 0) {
    rawBullets.push(`Active flood zones: ${topZones}.`);
  } else {
    rawBullets.push('No active road corridor flood closures.');
  }
  if (input.weatherSummary) {
    rawBullets.push(`Weather: ${input.weatherSummary}.`);
  }
  if (input.pendingOverrides > 0) {
    rawBullets.push(
      `Human Override Queue holds ${String(input.pendingOverrides)} pending decision${input.pendingOverrides === 1 ? '' : 's'}.`,
    );
  }

  const rawRisks: string[] = [];
  if (input.topRisk) {
    rawRisks.push(input.topRisk);
  }
  if (hazardCount > 0) {
    rawRisks.push(`Corridor inundation risk at ${topZones}; rerouting required around closures.`);
  }
  if (input.pendingOverrides > 0) {
    rawRisks.push(
      `${String(input.pendingOverrides)} low-confidence dispatch decision${input.pendingOverrides === 1 ? '' : 's'} held under fail-safe policy.`,
    );
  }
  if (rawRisks.length === 0) {
    rawRisks.push('No elevated corridor risks detected.');
  }

  const rawNextActions: string[] = [];
  if (input.pendingOverrides > 0) {
    rawNextActions.push(
      `Review ${String(input.pendingOverrides)} pending item${input.pendingOverrides === 1 ? '' : 's'} in the Override Queue.`,
    );
  }
  if (input.pendingOrders > 0) {
    rawNextActions.push(
      `Track fulfillment and vehicle assignment for ${String(input.pendingOrders)} pending order${input.pendingOrders === 1 ? '' : 's'}.`,
    );
  }
  if (hazardCount > 0) {
    rawNextActions.push('Keep convoys clear of inflated hazard zones until hysteresis clears.');
  }
  if (rawNextActions.length === 0) {
    rawNextActions.push('Maintain standby weather and river telemetry monitoring.');
  }

  return HydrogenTextOutputSchema.parse({
    headline: rawHeadline,
    bullets: rawBullets,
    risks: rawRisks,
    nextActions: rawNextActions,
  });
}

function buildTemplatePoRationale(input: PoRationaleInput): HydrogenTextOutput {
  const priorityLabel = input.priority.toUpperCase();
  const depotCount = new Set(input.lines.map((l) => l.depotId)).size;
  const lineSummary = input.lines
    .slice(0, 4)
    .map((l) => `${String(l.qty)} ${l.item} from ${l.depotId}`)
    .join('; ');
  const etaText = `${String(Math.round(input.etaMin))} min`;

  const rawHeadline =
    input.lines.length > 0
      ? `${priorityLabel} PO for ${input.campName} (${input.requestId}): ${String(depotCount)} depot${depotCount === 1 ? '' : 's'}, ETA ${etaText}`
      : `${priorityLabel} PO for ${input.campName} (${input.requestId}): backordered pending stock`;

  const rawBullets: string[] = [
    lineSummary
      ? `Allocation: ${lineSummary}.`
      : 'Allocation: no feasible depot stock lines available.',
    `Planned ETA ${etaText} with ${input.hazardExposure} corridor hazard exposure.`,
    `Unfulfilled shortfall line count: ${String(input.shortfallCount)}.`,
  ];

  const rawRisks: string[] = [];
  if (input.shortfallCount > 0) {
    rawRisks.push(
      `${String(input.shortfallCount)} requested item line${input.shortfallCount === 1 ? '' : 's'} remain in shortfall.`,
    );
  }
  if (input.hazardExposure.toLowerCase() !== 'none') {
    rawRisks.push(
      `Corridor hazard exposure is ${input.hazardExposure}; monitor detour advisories.`,
    );
  } else {
    rawRisks.push('Baseline route shows no active flood zone intersections.');
  }

  const rawNextActions: string[] = [];
  if (input.lines.length > 0) {
    rawNextActions.push(
      'Reserve stock lines and hand off to Dispatch Commander for convoy gating.',
    );
  } else {
    rawNextActions.push('Hold dispatch and escalate stock shortfall to commander.');
  }
  if (input.shortfallCount > 0) {
    rawNextActions.push('Re-evaluate secondary depots for remaining shortfall quantities.');
  }

  return HydrogenTextOutputSchema.parse({
    headline: rawHeadline,
    bullets: rawBullets,
    risks: rawRisks,
    nextActions: rawNextActions,
  });
}

function composeRationale(structured: HydrogenTextOutput): string {
  const firstBullet = structured.bullets[0];
  if (!firstBullet) {
    return sanitizePlainText(structured.headline, HYDROGEN_MAX_RATIONALE_LEN);
  }
  const normalizedHeadline = structured.headline.trim();
  const normalizedBullet = firstBullet.trim();
  if (normalizedHeadline.toLowerCase().includes(normalizedBullet.toLowerCase())) {
    return sanitizePlainText(normalizedHeadline, HYDROGEN_MAX_RATIONALE_LEN);
  }
  const separator = /[.!?]$/.test(normalizedHeadline) ? ' ' : '. ';
  return sanitizePlainText(
    `${normalizedHeadline}${separator}${normalizedBullet}`,
    HYDROGEN_MAX_RATIONALE_LEN,
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isUnknownArray(value: unknown): value is readonly unknown[] {
  return Array.isArray(value);
}

function extractTextFromContentArray(content: unknown): string {
  if (!isUnknownArray(content)) {
    return '';
  }
  const parts: string[] = [];
  for (const item of content) {
    if (!isRecord(item)) {
      continue;
    }
    const itemType = item.type;
    if ((itemType === undefined || itemType === 'text') && typeof item.text === 'string') {
      parts.push(item.text);
    }
  }
  return parts.join('');
}

function extractInteractionsText(payload: unknown): string | undefined {
  if (!isRecord(payload)) {
    return undefined;
  }

  // 1. Direct `output_text` string helper if present
  if (typeof payload.output_text === 'string' && payload.output_text.trim().length > 0) {
    return payload.output_text;
  }

  // 2. REST Interactions `steps` array: collect trailing model_output text parts
  if (isUnknownArray(payload.steps)) {
    const trailingParts: string[] = [];
    for (let i = payload.steps.length - 1; i >= 0; i -= 1) {
      const step = payload.steps[i];
      if (!isRecord(step)) {
        continue;
      }
      if (step.type === 'model_output') {
        const text = extractTextFromContentArray(step.content);
        if (text.length > 0) {
          trailingParts.unshift(text);
        }
      } else if (trailingParts.length > 0) {
        break;
      }
    }
    const joinedSteps = trailingParts.join('');
    if (joinedSteps.trim().length > 0) {
      return joinedSteps;
    }
  }

  // 3. `outputs` array shape (`[{ text: "..." }]`)
  if (isUnknownArray(payload.outputs)) {
    const outputParts: string[] = [];
    for (const item of payload.outputs) {
      if (!isRecord(item)) {
        continue;
      }
      if (typeof item.text === 'string' && item.text.length > 0) {
        outputParts.push(item.text);
      } else {
        const nested = extractTextFromContentArray(item.content);
        if (nested.length > 0) {
          outputParts.push(nested);
        }
      }
    }
    const joinedOutputs = outputParts.join('');
    if (joinedOutputs.trim().length > 0) {
      return joinedOutputs;
    }
  }

  // 4. Defensive `generateContent` `candidates[0].content.parts[0].text` fallback
  if (isUnknownArray(payload.candidates) && payload.candidates.length > 0) {
    const firstCandidate = payload.candidates[0];
    if (isRecord(firstCandidate) && isRecord(firstCandidate.content)) {
      const parts = firstCandidate.content.parts;
      if (isUnknownArray(parts)) {
        const candidateParts: string[] = [];
        for (const part of parts) {
          if (isRecord(part) && typeof part.text === 'string') {
            candidateParts.push(part.text);
          }
        }
        const joinedCandidates = candidateParts.join('');
        if (joinedCandidates.trim().length > 0) {
          return joinedCandidates;
        }
      }
    }
  }

  return undefined;
}

function stripMarkdownJsonFence(rawText: string): string {
  const trimmed = rawText.trim();
  const fenceMatch = /^```(?:json)?\s*\r?\n([\s\S]*?)\r?\n?```$/i.exec(trimmed);
  if (fenceMatch?.[1] !== undefined) {
    return fenceMatch[1].trim();
  }
  return trimmed;
}

export class HydrogenClient {
  private readonly apiKey: string;
  private readonly endpoint: string;
  private readonly model: string;
  private readonly timeoutMs: number;
  private readonly maxCallsPerSession: number;
  private readonly maxCacheEntries: number;
  private readonly fetchImpl: typeof fetch;
  private readonly logger: HydrogenLogger | undefined;
  private readonly budgetHook: HydrogenBudgetHook | undefined;

  private readonly cache = new Map<string, HydrogenTextOutput>();
  private readonly sessionCallCounts = new Map<string, number>();

  constructor(options: HydrogenClientOptions = {}) {
    this.apiKey = options.apiKey?.trim() ?? '';
    this.endpoint = options.endpoint?.trim() || HYDROGEN_ENDPOINT;
    this.model = options.model?.trim() || HYDROGEN_MODEL;
    this.timeoutMs =
      options.timeoutMs !== undefined && Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
        ? Math.round(options.timeoutMs)
        : HYDROGEN_DEFAULT_TIMEOUT_MS;
    this.maxCallsPerSession =
      options.maxCallsPerSession !== undefined && Number.isFinite(options.maxCallsPerSession)
        ? Math.max(0, Math.floor(options.maxCallsPerSession))
        : HYDROGEN_DEFAULT_MAX_CALLS_PER_SESSION;
    this.maxCacheEntries =
      options.maxCacheEntries !== undefined && Number.isFinite(options.maxCacheEntries)
        ? Math.max(0, Math.floor(options.maxCacheEntries))
        : HYDROGEN_DEFAULT_MAX_CACHE_ENTRIES;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.logger = options.logger;
    this.budgetHook = options.budgetHook;
  }

  getSessionCallCount(sessionId?: string): number {
    const key = this.resolveSessionKey(sessionId);
    return this.sessionCallCounts.get(key) ?? 0;
  }

  clearCache(): void {
    this.cache.clear();
  }

  async writeBrief(input: BriefInput, opts?: { sessionId?: string }): Promise<BriefResult> {
    const sanitized = sanitizeBriefInput(input);
    const cacheKey = hashHydrogenInput('brief', sanitized);

    const outcome = await this.generateStructured({
      operation: 'brief',
      cacheKey,
      prompt: buildBriefPrompt(sanitized),
      sessionId: opts?.sessionId,
      fallback: () => buildTemplateBrief(sanitized),
    });

    return {
      headline: outcome.output.headline,
      bullets: [...outcome.output.bullets],
      risks: [...outcome.output.risks],
      nextActions: [...outcome.output.nextActions],
      source: outcome.source,
      cached: outcome.cached,
      latencyMs: outcome.latencyMs,
    };
  }

  async writePoRationale(
    input: PoRationaleInput,
    opts?: { sessionId?: string },
  ): Promise<PoRationaleResult> {
    const sanitized = sanitizePoRationaleInput(input);
    const cacheKey = hashHydrogenInput('po_rationale', sanitized);

    const outcome = await this.generateStructured({
      operation: 'po_rationale',
      cacheKey,
      prompt: buildPoRationalePrompt(sanitized),
      sessionId: opts?.sessionId,
      fallback: () => buildTemplatePoRationale(sanitized),
    });

    const structured: HydrogenTextOutput = {
      headline: outcome.output.headline,
      bullets: [...outcome.output.bullets],
      risks: [...outcome.output.risks],
      nextActions: [...outcome.output.nextActions],
    };

    return {
      rationale: composeRationale(structured),
      structured,
      source: outcome.source,
      cached: outcome.cached,
      latencyMs: outcome.latencyMs,
    };
  }

  private resolveSessionKey(sessionId?: string): string {
    const trimmed = sessionId?.trim();
    return trimmed && trimmed.length > 0 ? trimmed : DEFAULT_SESSION_KEY;
  }

  private getCached(cacheKey: string): HydrogenTextOutput | undefined {
    if (this.maxCacheEntries <= 0) {
      return undefined;
    }
    const existing = this.cache.get(cacheKey);
    if (existing === undefined) {
      return undefined;
    }
    this.cache.delete(cacheKey);
    this.cache.set(cacheKey, existing);
    return {
      headline: existing.headline,
      bullets: [...existing.bullets],
      risks: [...existing.risks],
      nextActions: [...existing.nextActions],
    };
  }

  private setCached(cacheKey: string, value: HydrogenTextOutput): void {
    if (this.maxCacheEntries <= 0) {
      return;
    }
    if (this.cache.has(cacheKey)) {
      this.cache.delete(cacheKey);
    } else if (this.cache.size >= this.maxCacheEntries) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey !== undefined) {
        this.cache.delete(oldestKey);
      }
    }
    this.cache.set(cacheKey, {
      headline: value.headline,
      bullets: [...value.bullets],
      risks: [...value.risks],
      nextActions: [...value.nextActions],
    });
  }

  private incrementSessionCall(sessionKey: string): void {
    const prev = this.sessionCallCounts.get(sessionKey) ?? 0;
    if (this.sessionCallCounts.has(sessionKey)) {
      this.sessionCallCounts.delete(sessionKey);
    } else if (this.sessionCallCounts.size >= MAX_TRACKED_SESSIONS) {
      const oldest = this.sessionCallCounts.keys().next().value;
      if (oldest !== undefined) {
        this.sessionCallCounts.delete(oldest);
      }
    }
    this.sessionCallCounts.set(sessionKey, prev + 1);
  }

  private async generateStructured(params: {
    operation: 'brief' | 'po_rationale';
    cacheKey: string;
    prompt: string;
    sessionId: string | undefined;
    fallback: () => HydrogenTextOutput;
  }): Promise<{
    output: HydrogenTextOutput;
    source: HydrogenSource;
    cached: boolean;
    latencyMs: number;
  }> {
    const startedAt = performance.now();

    // 1. Check LRU hash cache first (does not consume session cap or budget)
    const cachedEntry = this.getCached(params.cacheKey);
    if (cachedEntry !== undefined) {
      return {
        output: cachedEntry,
        source: 'cached',
        cached: true,
        latencyMs: 0,
      };
    }

    // 2. Check API key availability
    if (this.apiKey.length === 0) {
      this.logger?.debug?.('Hydrogen disabled: missing GEMINI_API_KEY, using template fallback', {
        operation: params.operation,
      });
      return {
        output: params.fallback(),
        source: 'template',
        cached: false,
        latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
      };
    }

    const sessionKey = this.resolveSessionKey(params.sessionId);

    // 3. Check per-session call cap
    if ((this.sessionCallCounts.get(sessionKey) ?? 0) >= this.maxCallsPerSession) {
      this.logger?.warn('Hydrogen session cap reached, using template fallback', {
        operation: params.operation,
        sessionId: sessionKey,
        maxCallsPerSession: this.maxCallsPerSession,
      });
      return {
        output: params.fallback(),
        source: 'template',
        cached: false,
        latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
      };
    }

    // 4. Check external budget hook if provided
    if (this.budgetHook !== undefined) {
      try {
        const allowed = await this.budgetHook.canSpend({
          ...(params.sessionId !== undefined ? { sessionId: params.sessionId } : {}),
          operation: params.operation,
          estimatedCalls: 1,
        });
        if (!allowed) {
          this.logger?.warn('Hydrogen budget denied, using template fallback', {
            operation: params.operation,
            sessionId: sessionKey,
          });
          return {
            output: params.fallback(),
            source: 'template',
            cached: false,
            latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
          };
        }
      } catch (err) {
        this.logger?.warn('Hydrogen budgetHook.canSpend failed, using template fallback', {
          operation: params.operation,
          errorMessage: err instanceof Error ? err.message : 'unknown_error',
        });
        return {
          output: params.fallback(),
          source: 'template',
          cached: false,
          latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
        };
      }
    }

    // Re-check session cap after potential async budgetHook wait, then reserve call slot
    if ((this.sessionCallCounts.get(sessionKey) ?? 0) >= this.maxCallsPerSession) {
      this.logger?.warn('Hydrogen session cap reached, using template fallback', {
        operation: params.operation,
        sessionId: sessionKey,
        maxCallsPerSession: this.maxCallsPerSession,
      });
      return {
        output: params.fallback(),
        source: 'template',
        cached: false,
        latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
      };
    }
    this.incrementSessionCall(sessionKey);

    // 5. Execute Gemini Interactions REST API request with AbortController timeout
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
    }, this.timeoutMs);

    try {
      const requestBody = {
        model: this.model,
        input: params.prompt,
        store: false,
        generation_config: {
          thinking_level: HYDROGEN_DEFAULT_THINKING_LEVEL,
          max_output_tokens: HYDROGEN_DEFAULT_MAX_OUTPUT_TOKENS,
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: HYDROGEN_OUTPUT_JSON_SCHEMA,
        },
      };

      const response = await this.fetchImpl(this.endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': this.apiKey,
        },
        body: JSON.stringify(requestBody),
        signal: controller.signal,
      });

      if (!response.ok) {
        this.logger?.warn('Hydrogen upstream HTTP error, using template fallback', {
          operation: params.operation,
          model: this.model,
          status: response.status,
        });
        return {
          output: params.fallback(),
          source: 'template',
          cached: false,
          latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
        };
      }

      const rawBody = await response.text();
      let envelope: unknown;
      try {
        envelope = JSON.parse(rawBody);
      } catch {
        this.logger?.warn('Hydrogen response envelope invalid JSON, using template fallback', {
          operation: params.operation,
          model: this.model,
        });
        return {
          output: params.fallback(),
          source: 'template',
          cached: false,
          latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
        };
      }

      const rawModelText = extractInteractionsText(envelope);
      if (rawModelText === undefined) {
        this.logger?.warn('Hydrogen response missing model text, using template fallback', {
          operation: params.operation,
          model: this.model,
        });
        return {
          output: params.fallback(),
          source: 'template',
          cached: false,
          latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
        };
      }

      const jsonText = stripMarkdownJsonFence(rawModelText);
      let parsedContent: unknown;
      try {
        parsedContent = JSON.parse(jsonText);
      } catch {
        this.logger?.warn('Hydrogen structured output invalid JSON, using template fallback', {
          operation: params.operation,
          model: this.model,
        });
        return {
          output: params.fallback(),
          source: 'template',
          cached: false,
          latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
        };
      }

      const validated = HydrogenTextOutputSchema.safeParse(parsedContent);
      if (!validated.success) {
        this.logger?.warn(
          'Hydrogen structured output failed schema validation, using template fallback',
          {
            operation: params.operation,
            model: this.model,
            issueCount: validated.error.issues.length,
          },
        );
        return {
          output: params.fallback(),
          source: 'template',
          cached: false,
          latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
        };
      }

      this.setCached(params.cacheKey, validated.data);

      if (this.budgetHook !== undefined) {
        try {
          await this.budgetHook.record({
            ...(params.sessionId !== undefined ? { sessionId: params.sessionId } : {}),
            operation: params.operation,
            estimatedCalls: 1,
            cached: false,
            inputChars: params.prompt.length,
            outputChars: rawModelText.length,
          });
        } catch (err) {
          this.logger?.warn('Hydrogen budgetHook.record failed', {
            operation: params.operation,
            errorMessage: err instanceof Error ? err.message : 'unknown_error',
          });
        }
      }

      const latencyMs = Math.max(0, Math.round(performance.now() - startedAt));
      this.logger?.info('Hydrogen structured text generated', {
        operation: params.operation,
        model: this.model,
        latencyMs,
      });

      return {
        output: validated.data,
        source: 'gemini-4-hydrogen',
        cached: false,
        latencyMs,
      };
    } catch (err) {
      const isAbort = err instanceof Error && err.name === 'AbortError';
      this.logger?.warn(
        isAbort
          ? 'Hydrogen request timed out, using template fallback'
          : 'Hydrogen request failed, using template fallback',
        {
          operation: params.operation,
          model: this.model,
          errorName: err instanceof Error ? err.name : 'UnknownError',
        },
      );
      return {
        output: params.fallback(),
        source: 'template',
        cached: false,
        latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
      };
    } finally {
      clearTimeout(timer);
    }
  }
}

export function createHydrogenClient(options?: HydrogenClientOptions): HydrogenClient {
  return new HydrogenClient(options);
}
