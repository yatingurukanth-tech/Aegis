import { createHash } from 'node:crypto';
import { z } from 'zod';

export const HYDROGEN_MAX_HEADLINE_LEN = 140 as const;
export const HYDROGEN_MAX_ITEM_LEN = 200 as const;
export const HYDROGEN_MAX_RATIONALE_LEN = 280 as const;
export const HYDROGEN_MAX_BULLETS = 5 as const;
export const HYDROGEN_MAX_RISKS = 3 as const;
export const HYDROGEN_MAX_NEXT_ACTIONS = 3 as const;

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
    } else if (code > 0x1f && code !== 0x7f) {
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
  if (maxLen <= 0) return '';
  if (value.length <= maxLen) return value;
  let sliced = value.slice(0, maxLen).trimEnd();
  if (sliced.length > 0) {
    const lastCode = sliced.charCodeAt(sliced.length - 1);
    if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
      sliced = sliced.slice(0, -1).trimEnd();
    }
  }
  return sliced;
}

/** Strips HTML tags, control characters, and collapses whitespace into safe plain text. */
export function sanitizePlainText(value: string, maxLen?: number): string {
  const withoutTags = stripHtmlTags(value);
  const withoutControls = stripControlChars(withoutTags);
  const collapsed = withoutControls.replace(/\s+/g, ' ').trim();
  return maxLen === undefined ? collapsed : clampString(collapsed, maxLen);
}

function sanitizeList(items: readonly string[], maxItems: number, maxLen: number): string[] {
  const result: string[] = [];
  for (const item of items) {
    if (result.length >= maxItems) break;
    const clean = sanitizePlainText(item, maxLen);
    if (clean.length > 0) result.push(clean);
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

/** Normalizes arbitrary telemetry values (1 dp floats, sorted keys) for deterministic hashing. */
export function normalizeForHash(value: unknown): unknown {
  if (typeof value === 'number') return roundOneDecimal(value);
  if (typeof value === 'string' || typeof value === 'boolean' || value === null) return value;
  if (Array.isArray(value)) return value.map((item) => normalizeForHash(item));
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      const prop = record[key];
      if (prop !== undefined) sorted[key] = normalizeForHash(prop);
    }
    return sorted;
  }
  return null;
}

/** Computes a stable SHA-256 cache key for a Hydrogen brief or PO rationale input. */
export function hashHydrogenInput(kind: 'brief' | 'po_rationale', input: unknown): string {
  const canonical = JSON.stringify({ kind, input: normalizeForHash(input) });
  return createHash('sha256').update(canonical).digest('hex');
}

export function sanitizeBriefInput(input: BriefInput): BriefInput {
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

export function sanitizePoRationaleInput(input: PoRationaleInput): PoRationaleInput {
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

export function buildBriefPrompt(input: BriefInput): string {
  return [
    'You are the AEGIS SWARM situation brief generator for Hyderabad flood response.',
    'Produce strict JSON matching the schema from the operational telemetry below.',
    'Constraints: plain text only (no HTML, no markdown). headline <= 140 chars; bullets <= 5 items (<= 200 chars each); risks <= 3 items (<= 200 chars each); nextActions <= 3 items (<= 200 chars each).',
    'Telemetry:',
    JSON.stringify(input),
  ].join('\n');
}

export function buildPoRationalePrompt(input: PoRationaleInput): string {
  return [
    'You are the AEGIS SWARM purchase-order rationale writer for Hyderabad flood relief logistics.',
    'Produce strict JSON matching the schema explaining the depot allocation, ETA, shortfalls, and corridor hazard exposure.',
    'Constraints: plain text only (no HTML, no markdown). headline <= 140 chars; bullets <= 5 items (<= 200 chars each); risks <= 3 items (<= 200 chars each); nextActions <= 3 items (<= 200 chars each).',
    'Order Plan:',
    JSON.stringify(input),
  ].join('\n');
}

export function buildTemplateBrief(input: BriefInput): HydrogenTextOutput {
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
    hazardCount > 0
      ? `Active flood zones: ${topZones}.`
      : 'No active road corridor flood closures.',
  ];
  if (input.weatherSummary) rawBullets.push(`Weather: ${input.weatherSummary}.`);
  if (input.pendingOverrides > 0) {
    rawBullets.push(
      `Human Override Queue holds ${String(input.pendingOverrides)} pending decision${input.pendingOverrides === 1 ? '' : 's'}.`,
    );
  }

  const rawRisks: string[] = [];
  if (input.topRisk) rawRisks.push(input.topRisk);
  if (hazardCount > 0) {
    rawRisks.push(`Corridor inundation risk at ${topZones}; rerouting required around closures.`);
  }
  if (input.pendingOverrides > 0) {
    rawRisks.push(
      `${String(input.pendingOverrides)} low-confidence dispatch decision${input.pendingOverrides === 1 ? '' : 's'} held under fail-safe policy.`,
    );
  }
  if (rawRisks.length === 0) rawRisks.push('No elevated corridor risks detected.');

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

export function buildTemplatePoRationale(input: PoRationaleInput): HydrogenTextOutput {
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
  rawRisks.push(
    input.hazardExposure.toLowerCase() !== 'none'
      ? `Corridor hazard exposure is ${input.hazardExposure}; monitor detour advisories.`
      : 'Baseline route shows no active flood zone intersections.',
  );

  const rawNextActions: string[] = [
    input.lines.length > 0
      ? 'Reserve stock lines and hand off to Dispatch Commander for convoy gating.'
      : 'Hold dispatch and escalate stock shortfall to commander.',
  ];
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

export function composeRationale(structured: HydrogenTextOutput): string {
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
  if (!isUnknownArray(content)) return '';
  const parts: string[] = [];
  for (const item of content) {
    if (!isRecord(item)) continue;
    const itemType = item.type;
    if ((itemType === undefined || itemType === 'text') && typeof item.text === 'string') {
      parts.push(item.text);
    }
  }
  return parts.join('');
}

/** Extracts generated text across Gemini Interactions (`steps`/`outputs`/`output_text`) and `generateContent` shapes. */
export function extractInteractionsText(payload: unknown): string | undefined {
  if (!isRecord(payload)) return undefined;

  if (typeof payload.output_text === 'string' && payload.output_text.trim().length > 0) {
    return payload.output_text;
  }

  if (isUnknownArray(payload.steps)) {
    const trailingParts: string[] = [];
    for (let i = payload.steps.length - 1; i >= 0; i -= 1) {
      const step = payload.steps[i];
      if (!isRecord(step)) continue;
      if (step.type === 'model_output') {
        const text = extractTextFromContentArray(step.content);
        if (text.length > 0) trailingParts.unshift(text);
      } else if (trailingParts.length > 0) {
        break;
      }
    }
    const joinedSteps = trailingParts.join('');
    if (joinedSteps.trim().length > 0) return joinedSteps;
  }

  if (isUnknownArray(payload.outputs)) {
    const outputParts: string[] = [];
    for (const item of payload.outputs) {
      if (!isRecord(item)) continue;
      if (typeof item.text === 'string' && item.text.length > 0) {
        outputParts.push(item.text);
      } else {
        const nested = extractTextFromContentArray(item.content);
        if (nested.length > 0) outputParts.push(nested);
      }
    }
    const joinedOutputs = outputParts.join('');
    if (joinedOutputs.trim().length > 0) return joinedOutputs;
  }

  if (isUnknownArray(payload.candidates) && payload.candidates.length > 0) {
    const firstCandidate = payload.candidates[0];
    if (isRecord(firstCandidate) && isRecord(firstCandidate.content)) {
      const joined = extractTextFromContentArray(firstCandidate.content.parts);
      if (joined.trim().length > 0) return joined;
    }
  }

  return undefined;
}

export function stripMarkdownJsonFence(rawText: string): string {
  const trimmed = rawText.trim();
  const fenceMatch = /^```(?:json)?\s*\r?\n([\s\S]*?)\r?\n?```$/i.exec(trimmed);
  return fenceMatch?.[1] !== undefined ? fenceMatch[1].trim() : trimmed;
}
