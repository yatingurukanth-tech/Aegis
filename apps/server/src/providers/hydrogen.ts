import {
  type BriefInput,
  type HydrogenTextOutput,
  HYDROGEN_OUTPUT_JSON_SCHEMA,
  HydrogenTextOutputSchema,
  type PoRationaleInput,
  buildBriefPrompt,
  buildPoRationalePrompt,
  buildTemplateBrief,
  buildTemplatePoRationale,
  composeRationale,
  extractInteractionsText,
  hashHydrogenInput,
  sanitizeBriefInput,
  sanitizePoRationaleInput,
  stripMarkdownJsonFence,
} from './hydrogen-helpers.js';

export {
  HYDROGEN_MAX_BULLETS,
  HYDROGEN_MAX_HEADLINE_LEN,
  HYDROGEN_MAX_ITEM_LEN,
  HYDROGEN_MAX_NEXT_ACTIONS,
  HYDROGEN_MAX_RATIONALE_LEN,
  HYDROGEN_MAX_RISKS,
  HYDROGEN_OUTPUT_JSON_SCHEMA,
  HydrogenTextOutputSchema,
  hashHydrogenInput,
  normalizeForHash,
  sanitizePlainText,
  type ActiveHazardSummary,
  type BriefInput,
  type HydrogenTextOutput,
  type PoRationaleInput,
  type PoRationaleLine,
} from './hydrogen-helpers.js';

export const HYDROGEN_MODEL = 'gemini-4-hydrogen' as const;
export const HYDROGEN_ENDPOINT =
  'https://generativelanguage.googleapis.com/v1beta/interactions' as const;
export const HYDROGEN_DEFAULT_THINKING_LEVEL = 'low' as const;
export const HYDROGEN_DEFAULT_MAX_OUTPUT_TOKENS = 1024 as const;
export const HYDROGEN_DEFAULT_TIMEOUT_MS = 6000 as const;
export const HYDROGEN_DEFAULT_MAX_CALLS_PER_SESSION = 20 as const;
export const HYDROGEN_DEFAULT_MAX_CACHE_ENTRIES = 500 as const;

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

export interface BriefResult {
  headline: string;
  bullets: string[];
  risks: string[];
  nextActions: string[];
  source: HydrogenSource;
  cached: boolean;
  latencyMs: number;
}

export interface PoRationaleResult {
  rationale: string;
  structured: HydrogenTextOutput;
  source: HydrogenSource;
  cached: boolean;
  latencyMs: number;
}

function cloneOutput(output: HydrogenTextOutput): HydrogenTextOutput {
  return {
    headline: output.headline,
    bullets: [...output.bullets],
    risks: [...output.risks],
    nextActions: [...output.nextActions],
  };
}

/**
 * Client for `gemini-4-hydrogen` structured text generation (situation briefs and PO rationales)
 * with LRU state-hash caching, per-session call caps, budget hooks, and deterministic template fallbacks.
 */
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
    return this.sessionCallCounts.get(this.resolveSessionKey(sessionId)) ?? 0;
  }

  clearCache(): void {
    this.cache.clear();
  }

  /** Generates a sanitized plain-text situation brief (with cache and template fallback). */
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
      ...cloneOutput(outcome.output),
      source: outcome.source,
      cached: outcome.cached,
      latencyMs: outcome.latencyMs,
    };
  }

  /** Generates a sanitized plain-text purchase-order rationale (with cache and template fallback). */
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

    const structured = cloneOutput(outcome.output);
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
    if (this.maxCacheEntries <= 0) return undefined;
    const existing = this.cache.get(cacheKey);
    if (existing === undefined) return undefined;
    this.cache.delete(cacheKey);
    this.cache.set(cacheKey, existing);
    return cloneOutput(existing);
  }

  private setCached(cacheKey: string, value: HydrogenTextOutput): void {
    if (this.maxCacheEntries <= 0) return;
    if (this.cache.has(cacheKey)) {
      this.cache.delete(cacheKey);
    } else if (this.cache.size >= this.maxCacheEntries) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey !== undefined) this.cache.delete(oldestKey);
    }
    this.cache.set(cacheKey, cloneOutput(value));
  }

  private incrementSessionCall(sessionKey: string): void {
    const prev = this.sessionCallCounts.get(sessionKey) ?? 0;
    if (this.sessionCallCounts.has(sessionKey)) {
      this.sessionCallCounts.delete(sessionKey);
    } else if (this.sessionCallCounts.size >= MAX_TRACKED_SESSIONS) {
      const oldest = this.sessionCallCounts.keys().next().value;
      if (oldest !== undefined) this.sessionCallCounts.delete(oldest);
    }
    this.sessionCallCounts.set(sessionKey, prev + 1);
  }

  private templateOutcome(
    fallback: () => HydrogenTextOutput,
    startedAt: number,
  ): {
    output: HydrogenTextOutput;
    source: HydrogenSource;
    cached: boolean;
    latencyMs: number;
  } {
    return {
      output: fallback(),
      source: 'template',
      cached: false,
      latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
    };
  }

  private async canSpendBudget(
    operation: 'brief' | 'po_rationale',
    sessionId: string | undefined,
    sessionKey: string,
  ): Promise<boolean> {
    if (this.budgetHook === undefined) return true;
    try {
      const allowed = await this.budgetHook.canSpend({
        ...(sessionId !== undefined ? { sessionId } : {}),
        operation,
        estimatedCalls: 1,
      });
      if (!allowed) {
        this.logger?.warn('Hydrogen budget denied, using template fallback', {
          operation,
          sessionId: sessionKey,
        });
      }
      return allowed;
    } catch (err) {
      this.logger?.warn('Hydrogen budgetHook.canSpend failed, using template fallback', {
        operation,
        errorMessage: err instanceof Error ? err.message : 'unknown_error',
      });
      return false;
    }
  }

  private async requestValidatedOutput(
    operation: 'brief' | 'po_rationale',
    prompt: string,
  ): Promise<{ output: HydrogenTextOutput; rawModelText: string } | undefined> {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
    }, this.timeoutMs);

    try {
      const response = await this.fetchImpl(this.endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': this.apiKey,
        },
        body: JSON.stringify({
          model: this.model,
          input: prompt,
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
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        this.logger?.warn('Hydrogen upstream HTTP error, using template fallback', {
          operation,
          model: this.model,
          status: response.status,
        });
        return undefined;
      }

      const rawBody = await response.text();
      let envelope: unknown;
      try {
        envelope = JSON.parse(rawBody);
      } catch {
        this.logger?.warn('Hydrogen response envelope invalid JSON, using template fallback', {
          operation,
          model: this.model,
        });
        return undefined;
      }

      const rawModelText = extractInteractionsText(envelope);
      if (rawModelText === undefined) {
        this.logger?.warn('Hydrogen response missing model text, using template fallback', {
          operation,
          model: this.model,
        });
        return undefined;
      }

      let parsedContent: unknown;
      try {
        parsedContent = JSON.parse(stripMarkdownJsonFence(rawModelText));
      } catch {
        this.logger?.warn('Hydrogen structured output invalid JSON, using template fallback', {
          operation,
          model: this.model,
        });
        return undefined;
      }

      const validated = HydrogenTextOutputSchema.safeParse(parsedContent);
      if (!validated.success) {
        this.logger?.warn(
          'Hydrogen structured output failed schema validation, using template fallback',
          {
            operation,
            model: this.model,
            issueCount: validated.error.issues.length,
          },
        );
        return undefined;
      }

      return { output: validated.data, rawModelText };
    } catch (err) {
      const isAbort = err instanceof Error && err.name === 'AbortError';
      this.logger?.warn(
        isAbort
          ? 'Hydrogen request timed out, using template fallback'
          : 'Hydrogen request failed, using template fallback',
        {
          operation,
          model: this.model,
          errorName: err instanceof Error ? err.name : 'UnknownError',
        },
      );
      return undefined;
    } finally {
      clearTimeout(timer);
    }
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

    const cachedEntry = this.getCached(params.cacheKey);
    if (cachedEntry !== undefined) {
      return { output: cachedEntry, source: 'cached', cached: true, latencyMs: 0 };
    }

    if (this.apiKey.length === 0) {
      this.logger?.debug?.('Hydrogen disabled: missing GEMINI_API_KEY, using template fallback', {
        operation: params.operation,
      });
      return this.templateOutcome(params.fallback, startedAt);
    }

    const sessionKey = this.resolveSessionKey(params.sessionId);
    const hasRemainingSessionCap = (): boolean => {
      if ((this.sessionCallCounts.get(sessionKey) ?? 0) < this.maxCallsPerSession) {
        return true;
      }
      this.logger?.warn('Hydrogen session cap reached, using template fallback', {
        operation: params.operation,
        sessionId: sessionKey,
        maxCallsPerSession: this.maxCallsPerSession,
      });
      return false;
    };

    if (
      !hasRemainingSessionCap() ||
      !(await this.canSpendBudget(params.operation, params.sessionId, sessionKey)) ||
      !hasRemainingSessionCap()
    ) {
      return this.templateOutcome(params.fallback, startedAt);
    }

    this.incrementSessionCall(sessionKey);

    const result = await this.requestValidatedOutput(params.operation, params.prompt);
    if (result === undefined) {
      return this.templateOutcome(params.fallback, startedAt);
    }

    this.setCached(params.cacheKey, result.output);

    if (this.budgetHook !== undefined) {
      try {
        await this.budgetHook.record({
          ...(params.sessionId !== undefined ? { sessionId: params.sessionId } : {}),
          operation: params.operation,
          estimatedCalls: 1,
          cached: false,
          inputChars: params.prompt.length,
          outputChars: result.rawModelText.length,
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
      output: result.output,
      source: 'gemini-4-hydrogen',
      cached: false,
      latencyMs,
    };
  }
}

export function createHydrogenClient(options?: HydrogenClientOptions): HydrogenClient {
  return new HydrogenClient(options);
}
