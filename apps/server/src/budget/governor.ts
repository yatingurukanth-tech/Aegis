import {
  type BudgetCaps,
  type BudgetCategory,
  type BudgetLogger,
  type BudgetSnapshot,
  type BudgetSpendCheck,
  type BudgetStore,
  type DailyCounters,
  MemoryBudgetStore,
  type SessionCounters,
} from './types.js';

const ONE_MINUTE_MS = 60_000;
const TOKENS_PER_MILLION = 1_000_000;

/**
 * Cloudflare Workers AI neuron rates per 1M input tokens (02_CLEF_DECISION_SPEC.md §9).
 * Output tokens for Clef decision models are free; only input tokens are billed.
 */
export const CLEF_NEURON_RATES: Record<'clef-flash' | 'clef', number> = {
  'clef-flash': 3455,
  clef: 21818,
};

export const DEFAULT_BUDGET_CAPS: BudgetCaps = {
  cfDailyNeuronCap: 8000,
  geminiDailyDecisionCap: 10000,
  hydrogenDailyCap: 400,
  mapsDailyCap: 40,
  sessionDecisionCap: 400,
  sessionDecisionsPerMin: 20,
  hydrogenSessionCap: 20,
};

const ptDayFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Los_Angeles',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function formatUtcDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function formatPtDay(ms: number): string {
  return ptDayFormatter.format(new Date(ms));
}

function sanitizeNonNegative(value: number): number {
  if (!Number.isFinite(value) || value < 0) {
    return 0;
  }
  return value;
}

/**
 * Estimates Cloudflare neuron cost for a Clef invocation using `usage.neurons`
 * when supplied by Workers AI, or `inputTokens / 1e6 * rate` falling back to
 * `Math.ceil((charCount ?? 0) / 4)` tokens.
 */
export function estimateClefNeurons(
  model: 'clef-flash' | 'clef',
  usage: { neurons?: number; inputTokens?: number; charCount?: number },
): number {
  if (usage.neurons !== undefined) {
    return sanitizeNonNegative(usage.neurons);
  }

  const tokens =
    usage.inputTokens !== undefined
      ? sanitizeNonNegative(usage.inputTokens)
      : Math.ceil(sanitizeNonNegative(usage.charCount ?? 0) / 4);

  if (tokens === 0) {
    return 0;
  }

  return (tokens / TOKENS_PER_MILLION) * CLEF_NEURON_RATES[model];
}

export interface BudgetGovernorOptions extends Partial<BudgetCaps> {
  now?: () => number;
  store?: BudgetStore;
  logger?: BudgetLogger;
}

/**
 * Tracks daily and per-session AI/Maps budgets across independent quota reset clocks
 * (UTC midnight for Cloudflare Workers AI; America/Los_Angeles midnight for Google APIs).
 */
export class BudgetGovernor {
  private readonly caps: BudgetCaps;
  private readonly now: () => number;
  private readonly store: BudgetStore;
  private readonly logger: BudgetLogger | undefined;
  private readonly counters: DailyCounters;
  private readonly sessions = new Map<string, SessionCounters>();
  private dirty = false;

  constructor(options: BudgetGovernorOptions = {}) {
    this.caps = {
      cfDailyNeuronCap: options.cfDailyNeuronCap ?? DEFAULT_BUDGET_CAPS.cfDailyNeuronCap,
      geminiDailyDecisionCap:
        options.geminiDailyDecisionCap ?? DEFAULT_BUDGET_CAPS.geminiDailyDecisionCap,
      hydrogenDailyCap: options.hydrogenDailyCap ?? DEFAULT_BUDGET_CAPS.hydrogenDailyCap,
      mapsDailyCap: options.mapsDailyCap ?? DEFAULT_BUDGET_CAPS.mapsDailyCap,
      sessionDecisionCap: options.sessionDecisionCap ?? DEFAULT_BUDGET_CAPS.sessionDecisionCap,
      sessionDecisionsPerMin:
        options.sessionDecisionsPerMin ?? DEFAULT_BUDGET_CAPS.sessionDecisionsPerMin,
      hydrogenSessionCap: options.hydrogenSessionCap ?? DEFAULT_BUDGET_CAPS.hydrogenSessionCap,
    };
    this.now = options.now ?? (() => Date.now());
    this.store = options.store ?? new MemoryBudgetStore();
    this.logger = options.logger;

    const nowMs = this.now();
    this.counters = {
      utcDay: formatUtcDay(nowMs),
      ptDay: formatPtDay(nowMs),
      cfNeuronsUsed: 0,
      geminiDecisionsUsed: 0,
      hydrogenCallsUsed: 0,
      mapsCallsUsed: 0,
    };
  }

  async init(): Promise<void> {
    const nowMs = this.now();
    this.rolloverIfNeeded(nowMs);

    try {
      const loaded = await this.store.loadDayState(this.counters.utcDay, this.counters.ptDay);
      if (!loaded) {
        return;
      }

      if (
        (loaded.utcDay === undefined || loaded.utcDay === this.counters.utcDay) &&
        loaded.cfNeuronsUsed !== undefined
      ) {
        this.counters.cfNeuronsUsed = sanitizeNonNegative(loaded.cfNeuronsUsed);
      }

      if (loaded.ptDay === undefined || loaded.ptDay === this.counters.ptDay) {
        if (loaded.geminiDecisionsUsed !== undefined) {
          this.counters.geminiDecisionsUsed = sanitizeNonNegative(loaded.geminiDecisionsUsed);
        }
        if (loaded.hydrogenCallsUsed !== undefined) {
          this.counters.hydrogenCallsUsed = sanitizeNonNegative(loaded.hydrogenCallsUsed);
        }
        if (loaded.mapsCallsUsed !== undefined) {
          this.counters.mapsCallsUsed = sanitizeNonNegative(loaded.mapsCallsUsed);
        }
      }
    } catch (err) {
      this.logger?.warn('Failed to load budget state from store; starting from zero', {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  async flush(): Promise<void> {
    if (!this.dirty) {
      return;
    }

    const stateToSave: DailyCounters = { ...this.counters };
    this.dirty = false;

    try {
      await this.store.saveDayState(stateToSave);
    } catch (err) {
      this.dirty = true;
      this.logger?.warn('Failed to persist budget state to store', {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  canSpend(
    category: BudgetCategory,
    opts?: { amount?: number; sessionId?: string },
  ): BudgetSpendCheck {
    const nowMs = this.now();
    this.rolloverIfNeeded(nowMs);

    const explicitAmount = opts?.amount;
    if (explicitAmount !== undefined && (!Number.isFinite(explicitAmount) || explicitAmount < 0)) {
      return { allowed: false, reason: 'Invalid budget amount' };
    }

    const dailyCheck = this.checkDailyCap(category, explicitAmount);
    if (!dailyCheck.allowed) {
      return dailyCheck;
    }

    if (opts?.sessionId !== undefined) {
      return this.checkSessionCap(category, opts.sessionId, explicitAmount, nowMs);
    }

    return { allowed: true };
  }

  record(category: BudgetCategory, opts?: { amount?: number; sessionId?: string }): BudgetSnapshot {
    const nowMs = this.now();
    this.rolloverIfNeeded(nowMs);

    const amount = opts?.amount !== undefined ? sanitizeNonNegative(opts.amount) : 1;

    switch (category) {
      case 'cf_neurons':
        this.counters.cfNeuronsUsed += amount;
        break;
      case 'gemini_decisions':
        this.counters.geminiDecisionsUsed += amount;
        break;
      case 'hydrogen_calls':
        this.counters.hydrogenCallsUsed += amount;
        break;
      case 'maps_calls':
        this.counters.mapsCallsUsed += amount;
        break;
    }

    if (opts?.sessionId !== undefined) {
      const session = this.getOrCreateSession(opts.sessionId);
      if (category === 'cf_neurons') {
        session.decisionsUsed += 1;
        this.pruneSessionDecisions(session, nowMs);
        session.decisionTimestampsMs.push(nowMs);
      } else if (category === 'gemini_decisions') {
        const callCount = Math.max(0, Math.round(amount));
        session.decisionsUsed += callCount;
        this.pruneSessionDecisions(session, nowMs);
        for (let i = 0; i < callCount; i += 1) {
          session.decisionTimestampsMs.push(nowMs);
        }
      } else if (category === 'hydrogen_calls') {
        session.hydrogenUsed += amount;
      }
    }

    this.dirty = true;
    return this.buildSnapshot(nowMs, opts?.sessionId);
  }

  snapshot(sessionId?: string): BudgetSnapshot {
    const nowMs = this.now();
    this.rolloverIfNeeded(nowMs);
    return this.buildSnapshot(nowMs, sessionId);
  }

  clearSession(sessionId: string): void {
    this.sessions.delete(sessionId);
  }

  private checkDailyCap(category: BudgetCategory, explicitAmount?: number): BudgetSpendCheck {
    switch (category) {
      case 'cf_neurons': {
        const cap = this.caps.cfDailyNeuronCap;
        if (this.counters.cfNeuronsUsed >= cap) {
          return { allowed: false, reason: 'Daily Cloudflare neuron cap reached' };
        }
        if (explicitAmount !== undefined && this.counters.cfNeuronsUsed + explicitAmount > cap) {
          return { allowed: false, reason: 'Daily Cloudflare neuron cap exceeded' };
        }
        return { allowed: true };
      }
      case 'gemini_decisions': {
        const amount = explicitAmount ?? 1;
        const cap = this.caps.geminiDailyDecisionCap;
        if (
          this.counters.geminiDecisionsUsed >= cap ||
          this.counters.geminiDecisionsUsed + amount > cap
        ) {
          return { allowed: false, reason: 'Daily Gemini decision cap reached' };
        }
        return { allowed: true };
      }
      case 'hydrogen_calls': {
        const amount = explicitAmount ?? 1;
        const cap = this.caps.hydrogenDailyCap;
        if (
          this.counters.hydrogenCallsUsed >= cap ||
          this.counters.hydrogenCallsUsed + amount > cap
        ) {
          return { allowed: false, reason: 'Daily Hydrogen call cap reached' };
        }
        return { allowed: true };
      }
      case 'maps_calls': {
        const amount = explicitAmount ?? 1;
        const cap = this.caps.mapsDailyCap;
        if (this.counters.mapsCallsUsed >= cap || this.counters.mapsCallsUsed + amount > cap) {
          return { allowed: false, reason: 'Daily Maps call cap reached' };
        }
        return { allowed: true };
      }
    }
  }

  private checkSessionCap(
    category: BudgetCategory,
    sessionId: string,
    explicitAmount: number | undefined,
    nowMs: number,
  ): BudgetSpendCheck {
    const session = this.sessions.get(sessionId);

    if (category === 'cf_neurons' || category === 'gemini_decisions') {
      // For cf_neurons, `amount` measures neuron tokens rather than call count (1 decision = 1 call).
      const decisionCount = category === 'cf_neurons' ? 1 : (explicitAmount ?? 1);
      const decisionsUsed = session?.decisionsUsed ?? 0;

      if (
        decisionsUsed >= this.caps.sessionDecisionCap ||
        decisionsUsed + decisionCount > this.caps.sessionDecisionCap
      ) {
        return { allowed: false, reason: 'Session decision cap reached' };
      }

      if (session) {
        this.pruneSessionDecisions(session, nowMs);
      }
      const recentDecisions = session?.decisionTimestampsMs.length ?? 0;
      if (
        recentDecisions >= this.caps.sessionDecisionsPerMin ||
        recentDecisions + decisionCount > this.caps.sessionDecisionsPerMin
      ) {
        return { allowed: false, reason: 'Session decision per-minute rate limit reached' };
      }
      return { allowed: true };
    }

    if (category === 'hydrogen_calls') {
      const amount = explicitAmount ?? 1;
      const hydrogenUsed = session?.hydrogenUsed ?? 0;
      if (
        hydrogenUsed >= this.caps.hydrogenSessionCap ||
        hydrogenUsed + amount > this.caps.hydrogenSessionCap
      ) {
        return { allowed: false, reason: 'Session Hydrogen call cap reached' };
      }
      return { allowed: true };
    }

    return { allowed: true };
  }

  private buildSnapshot(nowMs: number, sessionId?: string): BudgetSnapshot {
    const cfCap = this.caps.cfDailyNeuronCap;
    const cfRemainingPct =
      cfCap <= 0
        ? 0
        : Math.max(0, Math.min(100, ((cfCap - this.counters.cfNeuronsUsed) * 100) / cfCap));

    const snap: BudgetSnapshot = {
      utcDay: this.counters.utcDay,
      ptDay: this.counters.ptDay,
      cfNeuronsUsed: this.counters.cfNeuronsUsed,
      cfNeuronsCap: cfCap,
      cfNeuronsRemainingPct: cfRemainingPct,
      geminiDecisionsUsed: this.counters.geminiDecisionsUsed,
      geminiDecisionsCap: this.caps.geminiDailyDecisionCap,
      hydrogenCallsUsed: this.counters.hydrogenCallsUsed,
      hydrogenCallsCap: this.caps.hydrogenDailyCap,
      mapsCallsUsed: this.counters.mapsCallsUsed,
      mapsCallsCap: this.caps.mapsDailyCap,
      updatedAt: new Date(nowMs).toISOString(),
    };

    if (sessionId !== undefined) {
      const session = this.sessions.get(sessionId);
      if (session) {
        this.pruneSessionDecisions(session, nowMs);
      }
      snap.session = {
        id: sessionId,
        decisionsUsed: session?.decisionsUsed ?? 0,
        decisionsCap: this.caps.sessionDecisionCap,
        decisionsInLastMinute: session?.decisionTimestampsMs.length ?? 0,
        decisionsPerMinCap: this.caps.sessionDecisionsPerMin,
        hydrogenUsed: session?.hydrogenUsed ?? 0,
        hydrogenCap: this.caps.hydrogenSessionCap,
      };
    }

    return snap;
  }

  private rolloverIfNeeded(nowMs: number): void {
    const currentUtcDay = formatUtcDay(nowMs);
    const currentPtDay = formatPtDay(nowMs);

    if (currentUtcDay !== this.counters.utcDay) {
      const previousNeurons = this.counters.cfNeuronsUsed;
      this.logger?.info('UTC day rollover; resetting Cloudflare neuron counter', {
        previousUtcDay: this.counters.utcDay,
        currentUtcDay,
        previousCfNeuronsUsed: previousNeurons,
      });
      this.counters.utcDay = currentUtcDay;
      this.counters.cfNeuronsUsed = 0;
      if (previousNeurons > 0) {
        this.dirty = true;
      }
    }

    if (currentPtDay !== this.counters.ptDay) {
      const hadUsage =
        this.counters.geminiDecisionsUsed > 0 ||
        this.counters.hydrogenCallsUsed > 0 ||
        this.counters.mapsCallsUsed > 0;
      this.logger?.info('Pacific day rollover; resetting Google daily counters', {
        previousPtDay: this.counters.ptDay,
        currentPtDay,
        previousGeminiDecisionsUsed: this.counters.geminiDecisionsUsed,
        previousHydrogenCallsUsed: this.counters.hydrogenCallsUsed,
        previousMapsCallsUsed: this.counters.mapsCallsUsed,
      });
      this.counters.ptDay = currentPtDay;
      this.counters.geminiDecisionsUsed = 0;
      this.counters.hydrogenCallsUsed = 0;
      this.counters.mapsCallsUsed = 0;
      if (hadUsage) {
        this.dirty = true;
      }
    }
  }

  private getOrCreateSession(sessionId: string): SessionCounters {
    const existing = this.sessions.get(sessionId);
    if (existing) {
      return existing;
    }
    const created: SessionCounters = {
      decisionsUsed: 0,
      hydrogenUsed: 0,
      decisionTimestampsMs: [],
    };
    this.sessions.set(sessionId, created);
    return created;
  }

  private pruneSessionDecisions(session: SessionCounters, nowMs: number): void {
    const cutoffMs = nowMs - ONE_MINUTE_MS;
    if (session.decisionTimestampsMs.length === 0) {
      return;
    }
    // Timestamps are normally monotonic, so check the oldest element before filtering.
    const oldest = session.decisionTimestampsMs[0];
    if (oldest !== undefined && oldest > cutoffMs) {
      return;
    }
    session.decisionTimestampsMs = session.decisionTimestampsMs.filter((ts) => ts > cutoffMs);
  }
}
