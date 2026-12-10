import { z } from 'zod';

export const BudgetCategorySchema = z.enum([
  'cf_neurons',
  'gemini_decisions',
  'hydrogen_calls',
  'maps_calls',
]);

export type BudgetCategory = z.infer<typeof BudgetCategorySchema>;

export interface DailyCounters {
  utcDay: string;
  ptDay: string;
  cfNeuronsUsed: number;
  geminiDecisionsUsed: number;
  hydrogenCallsUsed: number;
  mapsCallsUsed: number;
}

export interface SessionCounters {
  decisionsUsed: number;
  hydrogenUsed: number;
  decisionTimestampsMs: number[];
}

export interface SessionBudgetSnapshot {
  id: string;
  decisionsUsed: number;
  decisionsCap: number;
  decisionsInLastMinute: number;
  decisionsPerMinCap: number;
  hydrogenUsed: number;
  hydrogenCap: number;
}

export interface BudgetSnapshot {
  utcDay: string;
  ptDay: string;
  cfNeuronsUsed: number;
  cfNeuronsCap: number;
  cfNeuronsRemainingPct: number;
  geminiDecisionsUsed: number;
  geminiDecisionsCap: number;
  hydrogenCallsUsed: number;
  hydrogenCallsCap: number;
  mapsCallsUsed: number;
  mapsCallsCap: number;
  session?: SessionBudgetSnapshot;
  updatedAt: string;
}

export interface BudgetCaps {
  cfDailyNeuronCap: number;
  geminiDailyDecisionCap: number;
  hydrogenDailyCap: number;
  mapsDailyCap: number;
  sessionDecisionCap: number;
  sessionDecisionsPerMin: number;
  hydrogenSessionCap: number;
}

export interface BudgetSpendCheck {
  allowed: boolean;
  reason?: string;
}

export interface BudgetLogger {
  info(msg: string, meta?: Record<string, unknown>): void;
  warn(msg: string, meta?: Record<string, unknown>): void;
}

export interface BudgetStore {
  loadDayState(utcDay: string, ptDay: string): Promise<Partial<DailyCounters> | null>;
  saveDayState(state: DailyCounters): Promise<void>;
}

interface PtDayCounters {
  geminiDecisionsUsed: number;
  hydrogenCallsUsed: number;
  mapsCallsUsed: number;
}

/**
 * In-memory BudgetStore implementation keyed separately by UTC day (Cloudflare)
 * and Pacific day (Google Gemini / Maps) so partial-day rollovers preserve the
 * counters whose quota day has not yet crossed midnight.
 */
export class MemoryBudgetStore implements BudgetStore {
  private readonly utcNeurons = new Map<string, number>();
  private readonly ptCounters = new Map<string, PtDayCounters>();

  constructor(initial?: Partial<DailyCounters>) {
    if (initial?.utcDay !== undefined && initial.cfNeuronsUsed !== undefined) {
      this.utcNeurons.set(initial.utcDay, initial.cfNeuronsUsed);
    }
    if (
      initial?.ptDay !== undefined &&
      (initial.geminiDecisionsUsed !== undefined ||
        initial.hydrogenCallsUsed !== undefined ||
        initial.mapsCallsUsed !== undefined)
    ) {
      this.ptCounters.set(initial.ptDay, {
        geminiDecisionsUsed: initial.geminiDecisionsUsed ?? 0,
        hydrogenCallsUsed: initial.hydrogenCallsUsed ?? 0,
        mapsCallsUsed: initial.mapsCallsUsed ?? 0,
      });
    }
  }

  loadDayState(utcDay: string, ptDay: string): Promise<Partial<DailyCounters> | null> {
    const cfNeuronsUsed = this.utcNeurons.get(utcDay);
    const pt = this.ptCounters.get(ptDay);

    if (cfNeuronsUsed === undefined && pt === undefined) {
      return Promise.resolve(null);
    }

    const result: Partial<DailyCounters> = {
      utcDay,
      ptDay,
    };

    if (cfNeuronsUsed !== undefined) {
      result.cfNeuronsUsed = cfNeuronsUsed;
    }
    if (pt !== undefined) {
      result.geminiDecisionsUsed = pt.geminiDecisionsUsed;
      result.hydrogenCallsUsed = pt.hydrogenCallsUsed;
      result.mapsCallsUsed = pt.mapsCallsUsed;
    }

    return Promise.resolve(result);
  }

  saveDayState(state: DailyCounters): Promise<void> {
    this.utcNeurons.set(state.utcDay, state.cfNeuronsUsed);
    this.ptCounters.set(state.ptDay, {
      geminiDecisionsUsed: state.geminiDecisionsUsed,
      hydrogenCallsUsed: state.hydrogenCallsUsed,
      mapsCallsUsed: state.mapsCallsUsed,
    });
    return Promise.resolve();
  }
}
