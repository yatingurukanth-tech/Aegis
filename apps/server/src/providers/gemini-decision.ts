import { z } from 'zod';
import { type Answer, type QuestionSpec } from '@aegis/core';
import { CircuitBreaker, ProviderError, fetchJson } from '../infra/index.js';
import { normalizeProviderAnswer } from './clef.js';

export const GEMINI_DECISION_MODEL = 'gemini-decision-1' as const;
export const GEMINI_DECISION_ENDPOINT =
  'https://generativelanguage.googleapis.com/v1beta/decisions' as const;
export const GEMINI_DECISION_TIMEOUT_MS = 3_000 as const;

const RawGeminiDecisionPayloadSchema = z.object({
  answers: z.record(z.string(), z.unknown()),
  usageMetadata: z
    .object({
      promptTokenCount: z.number().finite().nonnegative().optional(),
      totalTokenCount: z.number().finite().nonnegative().optional(),
    })
    .optional(),
  usage: z
    .object({
      total_input_tokens: z.number().finite().nonnegative().optional(),
    })
    .optional(),
});

export interface GeminiDecisionRequest {
  state: unknown;
  questions: Record<string, QuestionSpec>;
}

export interface GeminiDecisionResult {
  answers: Record<string, Answer>;
  latencyMs: number;
  usage: {
    inputTokens?: number;
  };
}

export interface GeminiDecisionClientOptions {
  apiKey?: string;
  endpoint?: string;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
  now?: () => number;
  breaker?: CircuitBreaker;
}

export class GeminiDecisionClient {
  private readonly apiKey: string | undefined;
  private readonly endpoint: string;
  private readonly timeoutMs: number;
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;
  private readonly breaker: CircuitBreaker;

  constructor(options: GeminiDecisionClientOptions = {}) {
    this.apiKey = options.apiKey;
    this.endpoint = options.endpoint ?? GEMINI_DECISION_ENDPOINT;
    this.timeoutMs = options.timeoutMs ?? GEMINI_DECISION_TIMEOUT_MS;
    this.fetchFn = options.fetchFn ?? fetch;
    this.now = options.now ?? (() => Date.now());
    this.breaker =
      options.breaker ??
      new CircuitBreaker({
        name: GEMINI_DECISION_MODEL,
        failureThreshold: 3,
        cooldownMs: 60_000,
        now: this.now,
      });
  }

  isConfigured(): boolean {
    return Boolean(this.apiKey);
  }

  getBreaker(): CircuitBreaker {
    return this.breaker;
  }

  async run(req: GeminiDecisionRequest): Promise<GeminiDecisionResult> {
    if (!this.apiKey) {
      throw new ProviderError(
        'disabled',
        GEMINI_DECISION_MODEL,
        'GEMINI_API_KEY is not configured for gemini-decision-1',
      );
    }

    const questionEntries = Object.entries(req.questions);
    if (questionEntries.length === 0 || questionEntries.length > 64) {
      throw new ProviderError(
        'bad_request',
        GEMINI_DECISION_MODEL,
        `gemini-decision-1 supports 1-64 questions (got ${String(questionEntries.length)})`,
      );
    }

    const res = await fetchJson(this.endpoint, {
      provider: GEMINI_DECISION_MODEL,
      method: 'POST',
      headers: {
        'x-goog-api-key': this.apiKey,
      },
      json: {
        model: GEMINI_DECISION_MODEL,
        input: typeof req.state === 'string' ? req.state : JSON.stringify(req.state),
        questions: req.questions,
      },
      timeoutMs: this.timeoutMs,
      retries: 1,
      schema: RawGeminiDecisionPayloadSchema,
      breaker: this.breaker,
      fetchFn: this.fetchFn,
      now: this.now,
    });

    const answers: Record<string, Answer> = {};
    for (const [qId, spec] of questionEntries) {
      const rawAns = res.data.answers[qId];
      if (rawAns === undefined) {
        throw new ProviderError(
          'schema',
          GEMINI_DECISION_MODEL,
          `gemini-decision-1 response missing answer for "${qId}"`,
        );
      }
      answers[qId] = normalizeProviderAnswer(GEMINI_DECISION_MODEL, qId, spec, rawAns);
    }

    const inputTokens =
      res.data.usageMetadata?.promptTokenCount ?? res.data.usage?.total_input_tokens;

    return {
      answers,
      latencyMs: res.latencyMs,
      usage: {
        ...(inputTokens !== undefined ? { inputTokens: Math.round(inputTokens) } : {}),
      },
    };
  }
}
