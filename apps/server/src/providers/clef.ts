import { z } from 'zod';
import { type Answer, type QuestionSpec } from '@aegis/core';
import { CircuitBreaker, ProviderError, fetchJson } from '../infra/index.js';

export type ClefModel = 'clef-flash' | 'clef';

export const CLEF_MODEL_IDS: Record<ClefModel, string> = {
  'clef-flash': '@cf/cloudflare/clef-flash',
  clef: '@cf/cloudflare/clef',
};

export const CLEF_TIMEOUT_MS: Record<ClefModel, number> = {
  'clef-flash': 2_500,
  clef: 4_000,
};

const RawNoulAnswerSchema = z.object({
  type: z.literal('noul').optional(),
  noul: z.number().finite().min(0).max(1),
  confidence: z.number().finite().min(0).max(1).optional(),
});

const RawChoiceAnswerSchema = z.object({
  type: z.literal('choice').optional(),
  choice: z.string().min(1),
  probabilities: z.record(z.string(), z.number().finite().min(0).max(1)).optional(),
  confidence: z.number().finite().min(0).max(1).optional(),
});

const RawScoreAnswerSchema = z.object({
  type: z.literal('score').optional(),
  score: z.union([z.number().finite(), z.string().min(1)]).optional(),
  probabilities: z
    .union([
      z.array(z.number().finite().min(0).max(1)).min(1),
      z.record(z.string(), z.number().finite().min(0).max(1)),
    ])
    .optional(),
  confidence: z.number().finite().min(0).max(1).optional(),
});

const RawClefPayloadSchema = z.object({
  answers: z.record(z.string(), z.unknown()),
  usage: z
    .object({
      prompt_tokens: z.number().finite().nonnegative().optional(),
      input_tokens: z.number().finite().nonnegative().optional(),
      total_input_tokens: z.number().finite().nonnegative().optional(),
      neurons: z.number().finite().nonnegative().optional(),
    })
    .optional(),
});

const CloudflareEnvelopeSchema = z.object({
  result: z.unknown().optional(),
  success: z.boolean().optional(),
  errors: z.array(z.unknown()).optional(),
});

export interface ClefRunRequest {
  model: ClefModel;
  state: unknown;
  questions: Record<string, QuestionSpec>;
  images?: readonly string[];
}

export interface ClefRunResult {
  model: ClefModel;
  answers: Record<string, Answer>;
  latencyMs: number;
  usage: {
    inputTokens?: number;
    neurons?: number;
  };
}

export interface ClefClientOptions {
  accountId?: string;
  apiToken?: string;
  baseUrl?: string;
  fetchFn?: typeof fetch;
  now?: () => number;
  breakers?: Record<ClefModel, CircuitBreaker>;
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function parseScoreIndex(rawScore: number | string | undefined, criteriaLen: number): number {
  if (typeof rawScore === 'number' && Number.isFinite(rawScore)) {
    return Math.max(0, Math.min(criteriaLen - 1, rawScore));
  }
  if (typeof rawScore === 'string') {
    const match = /(\d+)$/.exec(rawScore.trim());
    if (match?.[1]) {
      const idx = Number.parseInt(match[1], 10);
      if (Number.isFinite(idx)) {
        return Math.max(0, Math.min(criteriaLen - 1, idx));
      }
    }
  }
  return 0;
}

export function normalizeProviderAnswer(
  provider: 'clef-flash' | 'clef' | 'gemini-decision-1',
  questionId: string,
  spec: QuestionSpec,
  raw: unknown,
): Answer {
  if (spec.type === 'noul') {
    const parsed = RawNoulAnswerSchema.safeParse(raw);
    if (!parsed.success) {
      throw new ProviderError(
        'schema',
        provider,
        `Invalid noul answer for "${questionId}": ${parsed.error.message}`,
      );
    }
    const p = clamp01(parsed.data.noul);
    const confidence =
      parsed.data.confidence !== undefined ? clamp01(parsed.data.confidence) : Math.max(p, 1 - p);
    return { type: 'noul', p, confidence };
  }

  if (spec.type === 'choice') {
    const parsed = RawChoiceAnswerSchema.safeParse(raw);
    if (!parsed.success) {
      throw new ProviderError(
        'schema',
        provider,
        `Invalid choice answer for "${questionId}": ${parsed.error.message}`,
      );
    }
    if (!Object.prototype.hasOwnProperty.call(spec.criteria, parsed.data.choice)) {
      throw new ProviderError(
        'schema',
        provider,
        `Choice "${parsed.data.choice}" for "${questionId}" is not in allowed criteria`,
      );
    }
    const probs = parsed.data.probabilities ?? {
      [parsed.data.choice]: parsed.data.confidence ?? 1,
    };
    const topProb = probs[parsed.data.choice];
    const confidence =
      parsed.data.confidence !== undefined
        ? clamp01(parsed.data.confidence)
        : clamp01(topProb ?? Math.max(0, ...Object.values(probs)));
    return {
      type: 'choice',
      top: parsed.data.choice,
      probs,
      confidence,
    };
  }

  // spec.type === 'score'
  const parsed = RawScoreAnswerSchema.safeParse(raw);
  if (!parsed.success) {
    throw new ProviderError(
      'schema',
      provider,
      `Invalid score answer for "${questionId}": ${parsed.error.message}`,
    );
  }

  const criteriaLen = spec.criteria.length;
  let probs: number[] = [];

  if (Array.isArray(parsed.data.probabilities)) {
    probs = parsed.data.probabilities.slice(0, criteriaLen).map(clamp01);
    while (probs.length < criteriaLen) {
      probs.push(0);
    }
  } else if (parsed.data.probabilities && typeof parsed.data.probabilities === 'object') {
    const probMap = parsed.data.probabilities;
    probs = spec.criteria.map((label, idx) => {
      const byLevelKey = probMap[`level_${String(idx)}`];
      if (byLevelKey !== undefined) return clamp01(byLevelKey);
      const byIndex = probMap[String(idx)];
      if (byIndex !== undefined) return clamp01(byIndex);
      const byLabel = probMap[label];
      if (byLabel !== undefined) return clamp01(byLabel);
      return 0;
    });
  }

  if (probs.length === 0) {
    const fallbackIdx = Math.round(parseScoreIndex(parsed.data.score, criteriaLen));
    probs = Array.from({ length: criteriaLen }, (_, idx) => (idx === fallbackIdx ? 1 : 0));
  }

  const sum = probs.reduce((acc, v) => acc + v, 0);
  let weightedLevel = parseScoreIndex(parsed.data.score, criteriaLen);
  if (sum > 0) {
    weightedLevel = probs.reduce((acc, p, idx) => acc + idx * (p / sum), 0);
  }

  const maxProb = Math.max(0, ...probs);
  const confidence =
    parsed.data.confidence !== undefined ? clamp01(parsed.data.confidence) : clamp01(maxProb);

  return {
    type: 'score',
    level: Math.round(weightedLevel * 100) / 100,
    probs,
    confidence,
  };
}

export class ClefClient {
  private readonly accountId: string | undefined;
  private readonly apiToken: string | undefined;
  private readonly baseUrl: string;
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;
  private readonly breakers: Record<ClefModel, CircuitBreaker>;

  constructor(options: ClefClientOptions = {}) {
    this.accountId = options.accountId;
    this.apiToken = options.apiToken;
    this.baseUrl = options.baseUrl ?? 'https://api.cloudflare.com/client/v4/accounts';
    this.fetchFn = options.fetchFn ?? fetch;
    this.now = options.now ?? (() => Date.now());
    this.breakers = options.breakers ?? {
      'clef-flash': new CircuitBreaker({
        name: 'clef-flash',
        failureThreshold: 3,
        cooldownMs: 60_000,
        now: this.now,
      }),
      clef: new CircuitBreaker({
        name: 'clef',
        failureThreshold: 3,
        cooldownMs: 60_000,
        now: this.now,
      }),
    };
  }

  isConfigured(): boolean {
    return Boolean(this.accountId && this.apiToken);
  }

  getBreaker(model: ClefModel): CircuitBreaker {
    return this.breakers[model];
  }

  async run(req: ClefRunRequest): Promise<ClefRunResult> {
    if (!this.accountId || !this.apiToken) {
      throw new ProviderError(
        'disabled',
        req.model,
        'Cloudflare Clef credentials are not configured',
      );
    }

    const questionEntries = Object.entries(req.questions);
    if (questionEntries.length === 0 || questionEntries.length > 64) {
      throw new ProviderError(
        'bad_request',
        req.model,
        `Clef supports 1-64 questions per request (got ${String(questionEntries.length)})`,
      );
    }

    const modelId = CLEF_MODEL_IDS[req.model];
    const url = `${this.baseUrl}/${encodeURIComponent(this.accountId)}/ai/run/${modelId}`;
    const body: Record<string, unknown> = {
      model: req.model,
      state: req.state,
      questions: req.questions,
    };
    if (req.images && req.images.length > 0) {
      body.images = req.images.slice(0, 4);
    }

    const res = await fetchJson(url, {
      provider: req.model,
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiToken}`,
      },
      json: body,
      timeoutMs: CLEF_TIMEOUT_MS[req.model],
      retries: 1,
      breaker: this.breakers[req.model],
      fetchFn: this.fetchFn,
      now: this.now,
    });

    const envelopeCheck = CloudflareEnvelopeSchema.safeParse(res.data);
    if (envelopeCheck.success && envelopeCheck.data.success === false) {
      throw new ProviderError('upstream_5xx', req.model, 'Clef API returned success=false');
    }
    const unwrapped =
      envelopeCheck.success && envelopeCheck.data.result !== undefined
        ? envelopeCheck.data.result
        : res.data;

    const payloadParsed = RawClefPayloadSchema.safeParse(unwrapped);
    if (!payloadParsed.success) {
      throw new ProviderError(
        'schema',
        req.model,
        `Clef response schema mismatch: ${payloadParsed.error.message}`,
      );
    }

    const answers: Record<string, Answer> = {};
    for (const [qId, spec] of questionEntries) {
      const rawAns = payloadParsed.data.answers[qId];
      if (rawAns === undefined) {
        throw new ProviderError('schema', req.model, `Clef response missing answer for "${qId}"`);
      }
      answers[qId] = normalizeProviderAnswer(req.model, qId, spec, rawAns);
    }

    const rawUsage = payloadParsed.data.usage;
    const inputTokens =
      rawUsage?.total_input_tokens ?? rawUsage?.input_tokens ?? rawUsage?.prompt_tokens;

    return {
      model: req.model,
      answers,
      latencyMs: res.latencyMs,
      usage: {
        ...(inputTokens !== undefined ? { inputTokens: Math.round(inputTokens) } : {}),
        ...(rawUsage?.neurons !== undefined ? { neurons: rawUsage.neurons } : {}),
      },
    };
  }
}
