import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  type Answer,
  type DecisionProvider,
  type DecisionRecord,
  type DecisionRequest,
  type DecisionResult,
  type OverrideItem,
  type QuestionSpec,
} from '@aegis/core';
import { BudgetGovernor, estimateClefNeurons } from '../budget/index.js';
import { resolveDataFilePath } from '../infra/index.js';
import { ClefClient, type ClefModel } from '../providers/clef.js';
import { GeminiDecisionClient } from '../providers/gemini-decision.js';

export const DEFAULT_CONFIDENCE_MIN = 0.7;
export const DEFAULT_CACHE_TTL_MS = 30 * 60 * 1000;
export const DEFAULT_MAX_CACHE_ENTRIES = 500;

const VOLATILE_TIMESTAMP_KEYS = new Set([
  'timestamp',
  'observedAt',
  'updatedAt',
  'createdAt',
  'simTime',
  'updatedSim',
  'createdSim',
  'nowMs',
]);

export function normalizeStateForHash(value: unknown): unknown {
  if (value === null || value === undefined) {
    return value;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    return Math.round(value * 10) / 10;
  }
  if (Array.isArray(value)) {
    return value.map((item) => normalizeStateForHash(item));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    const entries = Object.entries(value).sort(([a], [b]) => a.localeCompare(b));
    for (const [key, v] of entries) {
      if (VOLATILE_TIMESTAMP_KEYS.has(key)) continue;
      if (v !== undefined) {
        out[key] = normalizeStateForHash(v);
      }
    }
    return out;
  }
  return value;
}

export function computeDecisionStateHash(
  purpose: string,
  state: unknown,
  questions: Record<string, QuestionSpec>,
): string {
  const normalized = {
    purpose,
    state: normalizeStateForHash(state),
    questions: normalizeStateForHash(questions),
  };
  return createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
}

interface LruCacheEntry {
  result: DecisionResult;
  createdAtMs: number;
}

export interface RecordedDecisionMap {
  [stateHash: string]: Record<string, Answer>;
}

export interface DecisionEngineOptions {
  clef?: ClefClient;
  geminiDecision?: GeminiDecisionClient;
  budget?: BudgetGovernor;
  confidenceMin?: number;
  cacheTtlMs?: number;
  maxCacheEntries?: number;
  recordedPath?: string;
  recordedDecisions?: RecordedDecisionMap;
  now?: () => number;
  onRecord?: (record: DecisionRecord) => void;
  onOverride?: (override: OverrideItem) => void;
}

/**
 * Extended outcome returned by `DecisionEngine.decide()`, including any fail-safe
 * `OverrideItem`s created, the normalized `stateHash`, tier `ladder`, and optional `rulesBaseline`.
 */
export interface DecideOutcome extends DecisionResult {
  overrides: OverrideItem[];
  stateHash: string;
  ladder: DecisionProvider[];
  rulesBaseline?: Record<string, Answer>;
}

function loadRecordedDecisions(filePath: string): RecordedDecisionMap {
  try {
    const raw = readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as RecordedDecisionMap;
    }
    return {};
  } catch {
    return {};
  }
}

function synthesizeSafeAnswer(spec: QuestionSpec, safeDefault: unknown): Answer {
  if (spec.type === 'noul') {
    const p = safeDefault === true || safeDefault === 'true' || safeDefault === 1 ? 1 : 0;
    return { type: 'noul', p, confidence: 1 };
  }
  if (spec.type === 'choice') {
    const keys = Object.keys(spec.criteria);
    const chosen =
      typeof safeDefault === 'string' && keys.includes(safeDefault)
        ? safeDefault
        : (keys[0] ?? 'hold');
    const probs: Record<string, number> = {};
    for (const k of keys) {
      probs[k] = k === chosen ? 1 : 0;
    }
    return { type: 'choice', top: chosen, probs, confidence: 1 };
  }
  // score
  const maxIdx = Math.max(0, spec.criteria.length - 1);
  const rawNum = typeof safeDefault === 'number' ? safeDefault : Number(safeDefault);
  const level = Number.isFinite(rawNum) ? Math.max(0, Math.min(maxIdx, rawNum)) : 0;
  const probs = Array.from({ length: spec.criteria.length }, (_, idx) =>
    idx === Math.round(level) ? 1 : 0,
  );
  return { type: 'score', level, probs, confidence: 1 };
}

function applySafeDefaultToAnswer(
  spec: QuestionSpec,
  existing: Answer | undefined,
  safeDefault: unknown,
): Answer {
  const safe = synthesizeSafeAnswer(spec, safeDefault);
  if (!existing) return safe;
  if (spec.type === 'choice' && safe.type === 'choice' && existing.type === 'choice') {
    return {
      type: 'choice',
      top: safe.top,
      probs: existing.probs,
      confidence: existing.confidence,
    };
  }
  if (spec.type === 'noul' && safe.type === 'noul' && existing.type === 'noul') {
    return {
      type: 'noul',
      p: safe.p,
      confidence: existing.confidence,
    };
  }
  if (spec.type === 'score' && safe.type === 'score' && existing.type === 'score') {
    return {
      type: 'score',
      level: safe.level,
      probs: safe.probs,
      confidence: existing.confidence,
    };
  }
  return safe;
}

function findLowConfidenceQuestions(
  questions: Record<string, QuestionSpec>,
  answers: Record<string, Answer>,
  rulesBaseline: Record<string, Answer> | undefined,
  confidenceMin: number,
): string[] {
  const low: string[] = [];
  for (const [qId, spec] of Object.entries(questions)) {
    const ans = answers[qId];
    if (!ans) {
      low.push(qId);
      continue;
    }

    const isLowConf =
      ans.type === 'noul'
        ? ans.confidence < confidenceMin || (ans.p > 1 - confidenceMin && ans.p < confidenceMin)
        : ans.confidence < confidenceMin;

    if (isLowConf) {
      low.push(qId);
      continue;
    }

    if (spec.type === 'score' && ans.type === 'score' && rulesBaseline) {
      const ruleAns = rulesBaseline[qId];
      if (ruleAns?.type === 'score' && Math.abs(ans.level - ruleAns.level) >= 2) {
        low.push(qId);
      }
    }
  }
  return low;
}

function buildOverrideItem(
  decisionId: string,
  purpose: DecisionRequest['purpose'],
  qId: string,
  spec: QuestionSpec,
  answer: Answer | undefined,
  safeDefault: unknown,
): OverrideItem {
  let options: string[] = ['hold', 'approve'];
  let probs: Record<string, number> | undefined;

  if (spec.type === 'choice') {
    options = Object.keys(spec.criteria);
    if (answer?.type === 'choice') probs = answer.probs;
  } else if (spec.type === 'noul') {
    options = ['false', 'true'];
    if (answer?.type === 'noul') {
      probs = { true: answer.p, false: Number((1 - answer.p).toFixed(4)) };
    }
  } else {
    options = spec.criteria;
    if (answer?.type === 'score') {
      const scoreProbs: Record<string, number> = {};
      spec.criteria.forEach((label, idx) => {
        scoreProbs[label] = answer.probs[idx] ?? 0;
      });
      probs = scoreProbs;
    }
  }

  const safeDefaultStr =
    typeof safeDefault === 'string' ||
    typeof safeDefault === 'number' ||
    typeof safeDefault === 'boolean'
      ? String(safeDefault)
      : (options[0] ?? 'hold');

  return {
    id: `ovr_${randomUUID().slice(0, 8)}`,
    decisionId,
    questionId: qId,
    summary: `Low-confidence ${purpose} decision for ${qId}`,
    context: spec.instructions,
    options: options.length > 0 ? options : ['hold'],
    ...(probs ? { probs } : {}),
    safeDefault: safeDefaultStr,
    status: 'pending',
  };
}

export class DecisionEngine {
  private readonly clef: ClefClient;
  private readonly geminiDecision: GeminiDecisionClient;
  private readonly budget: BudgetGovernor;
  private readonly confidenceMin: number;
  private readonly cacheTtlMs: number;
  private readonly maxCacheEntries: number;
  private readonly now: () => number;
  private readonly recorded: RecordedDecisionMap;
  private readonly cache = new Map<string, LruCacheEntry>();
  private readonly onRecord: ((record: DecisionRecord) => void) | undefined;
  private readonly onOverride: ((override: OverrideItem) => void) | undefined;

  constructor(options: DecisionEngineOptions = {}) {
    this.clef = options.clef ?? new ClefClient();
    this.geminiDecision = options.geminiDecision ?? new GeminiDecisionClient();
    this.budget = options.budget ?? new BudgetGovernor();
    this.confidenceMin = options.confidenceMin ?? DEFAULT_CONFIDENCE_MIN;
    this.cacheTtlMs = options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
    this.maxCacheEntries = options.maxCacheEntries ?? DEFAULT_MAX_CACHE_ENTRIES;
    this.now = options.now ?? (() => Date.now());
    this.onRecord = options.onRecord;
    this.onOverride = options.onOverride;

    const recordedPath = options.recordedPath ?? resolveDataFilePath('clef-recorded.json');
    this.recorded = options.recordedDecisions ?? loadRecordedDecisions(recordedPath);
  }

  /** Clears the in-memory 30-minute decision LRU cache. */
  clearCache(): void {
    this.cache.clear();
  }

  /**
   * Executes the 4-tier decision ladder (`clef-flash` -> `clef` -> `gemini-decision-1` -> `rules`)
   * with state hashing, LRU + recorded cache lookup, budget enforcement, and fail-safe overrides.
   */
  async decide(req: DecisionRequest): Promise<DecideOutcome> {
    const startMs = this.now();
    const id = `dec_${randomUUID().slice(0, 8)}`;
    const stateHash = computeDecisionStateHash(req.purpose, req.state, req.questions);
    const ladder: DecisionProvider[] = [];

    // 1. In-memory LRU cache lookup
    const cachedEntry = this.cache.get(stateHash);
    if (cachedEntry) {
      if (this.now() - cachedEntry.createdAtMs < this.cacheTtlMs) {
        this.cache.delete(stateHash);
        this.cache.set(stateHash, cachedEntry);
        return {
          ...cachedEntry.result,
          id,
          cached: true,
          latencyMs: 0,
          overrides: [],
          stateHash,
          ladder: [cachedEntry.result.provider],
        };
      }
      this.cache.delete(stateHash);
    }

    // 2. Recorded fixture lookup
    const recordedAnswers = this.recorded[stateHash];
    if (recordedAnswers) {
      const outcome: DecideOutcome = {
        id,
        provider: 'recorded',
        answers: recordedAnswers,
        lowConfidence: [],
        cached: true,
        latencyMs: 0,
        overrides: [],
        stateHash,
        ladder: ['recorded'],
      };
      this.emitRecord(outcome, req.purpose, stateHash, ['recorded'], undefined);
      return outcome;
    }

    // Compute deterministic rules baseline once (used for disagreement check & Tier 4 fallback)
    let rulesBaseline: Record<string, Answer> | undefined;
    try {
      rulesBaseline = req.rules?.();
    } catch {
      rulesBaseline = undefined;
    }

    const primaryModel: ClefModel = req.highStakes ? 'clef' : 'clef-flash';
    let chosenProvider: DecisionProvider | undefined;
    let answers: Record<string, Answer> | undefined;
    let usage: DecisionResult['usage'];
    let escalatedFrom: string[] | undefined;

    // 3. Budget check & Tier 1/2 (Clef)
    if (this.canSpendClef(req.sessionId)) {
      try {
        const primary = await this.runClefTier(
          primaryModel,
          req.state,
          req.questions,
          req.sessionId,
          ladder,
        );
        chosenProvider = primaryModel;
        answers = { ...primary.answers };
        usage = primary.usage;

        // Check low-confidence & disagreement -> subset escalate to `clef`
        const initialLow = findLowConfidenceQuestions(
          req.questions,
          answers,
          rulesBaseline,
          this.confidenceMin,
        );

        if (
          initialLow.length > 0 &&
          primaryModel === 'clef-flash' &&
          this.canSpendClef(req.sessionId)
        ) {
          const subsetQuestions: Record<string, QuestionSpec> = {};
          for (const qId of initialLow) {
            const spec = req.questions[qId];
            if (spec) subsetQuestions[qId] = spec;
          }
          try {
            const escalated = await this.runClefTier(
              'clef',
              req.state,
              subsetQuestions,
              req.sessionId,
              ladder,
            );
            answers = { ...answers, ...escalated.answers };
            escalatedFrom = initialLow;
            chosenProvider = 'clef';
            usage = {
              ...(usage.inputTokens !== undefined || escalated.usage.inputTokens !== undefined
                ? { inputTokens: (usage.inputTokens ?? 0) + (escalated.usage.inputTokens ?? 0) }
                : {}),
              neurons: (usage.neurons ?? 0) + (escalated.usage.neurons ?? 0),
            };
          } catch {
            // Escalation failed; keep primary answers and let lowConfidence trigger OverrideItem
          }
        }
      } catch {
        // Primary Clef failed; fall through to Tier 3 (gemini-decision-1)
      }
    }

    // 4. Tier 3: gemini-decision-1 fallback
    if (
      !answers &&
      this.geminiDecision.isConfigured() &&
      this.budget.canSpend('gemini_decisions', {
        ...(req.sessionId ? { sessionId: req.sessionId } : {}),
      }).allowed
    ) {
      try {
        ladder.push('gemini-decision-1');
        const gemRes = await this.geminiDecision.run({
          state: req.state,
          questions: req.questions,
        });
        this.budget.record('gemini_decisions', {
          amount: 1,
          ...(req.sessionId ? { sessionId: req.sessionId } : {}),
        });
        chosenProvider = 'gemini-decision-1';
        answers = gemRes.answers;
        if (gemRes.usage.inputTokens !== undefined) {
          usage = { inputTokens: gemRes.usage.inputTokens };
        }
      } catch {
        // Fall through to Tier 4 (rules)
      }
    }

    // 5. Tier 4: deterministic rules or synthesized safe defaults (never throws)
    if (!answers) {
      ladder.push('rules');
      chosenProvider = 'rules';
      if (rulesBaseline) {
        answers = { ...rulesBaseline };
      } else {
        answers = {};
        for (const [qId, spec] of Object.entries(req.questions)) {
          answers[qId] = synthesizeSafeAnswer(spec, req.safeDefaults[qId]);
        }
      }
    }

    const lowConfidence =
      chosenProvider === 'rules'
        ? []
        : findLowConfidenceQuestions(req.questions, answers, rulesBaseline, this.confidenceMin);

    const overrides: OverrideItem[] = [];
    for (const qId of lowConfidence) {
      const spec = req.questions[qId];
      if (!spec) continue;
      const safeDefault = req.safeDefaults[qId];
      const item = buildOverrideItem(id, req.purpose, qId, spec, answers[qId], safeDefault);
      overrides.push(item);
      this.onOverride?.(item);
      // Fail-safe: apply safeDefault immediately
      answers[qId] = applySafeDefaultToAnswer(spec, answers[qId], safeDefault);
    }

    const latencyMs = Math.max(0, this.now() - startMs);
    const result: DecisionResult = {
      id,
      provider: chosenProvider ?? 'rules',
      answers,
      lowConfidence,
      ...(escalatedFrom && escalatedFrom.length > 0 ? { escalatedFrom } : {}),
      cached: false,
      latencyMs,
      ...(usage ? { usage } : {}),
    };

    // Only cache confident, non-overridden AI decisions (never cache Tier 4 rules fallback)
    if (chosenProvider !== 'rules' && lowConfidence.length === 0) {
      if (this.cache.size >= this.maxCacheEntries) {
        const oldestKey = this.cache.keys().next().value;
        if (oldestKey !== undefined) {
          this.cache.delete(oldestKey);
        }
      }
      this.cache.set(stateHash, { result, createdAtMs: this.now() });
    }

    const outcome: DecideOutcome = {
      ...result,
      overrides,
      stateHash,
      ladder: ladder.length > 0 ? ladder : [result.provider],
      ...(rulesBaseline ? { rulesBaseline } : {}),
    };

    this.emitRecord(outcome, req.purpose, stateHash, outcome.ladder, rulesBaseline);
    return outcome;
  }

  private canSpendClef(sessionId: string | undefined): boolean {
    return (
      this.clef.isConfigured() &&
      this.budget.canSpend('cf_neurons', {
        ...(sessionId ? { sessionId } : {}),
      }).allowed
    );
  }

  private async runClefTier(
    model: ClefModel,
    state: unknown,
    questions: Record<string, QuestionSpec>,
    sessionId: string | undefined,
    ladder: DecisionProvider[],
  ): Promise<{ answers: Record<string, Answer>; usage: NonNullable<DecisionResult['usage']> }> {
    ladder.push(model);
    const res = await this.clef.run({ model, state, questions });
    const neurons = estimateClefNeurons(model, {
      ...(res.usage.neurons !== undefined ? { neurons: res.usage.neurons } : {}),
      ...(res.usage.inputTokens !== undefined ? { inputTokens: res.usage.inputTokens } : {}),
      charCount: JSON.stringify({ state, questions }).length,
    });
    this.budget.record('cf_neurons', {
      amount: neurons,
      ...(sessionId ? { sessionId } : {}),
    });
    return {
      answers: res.answers,
      usage: {
        ...(res.usage.inputTokens !== undefined ? { inputTokens: res.usage.inputTokens } : {}),
        neurons,
      },
    };
  }

  private emitRecord(
    result: DecisionResult,
    purpose: DecisionRequest['purpose'],
    stateHash: string,
    ladder: DecisionProvider[],
    rulesBaseline: Record<string, Answer> | undefined,
  ): void {
    if (!this.onRecord) return;
    this.onRecord({
      id: result.id,
      purpose,
      stateHash,
      ladder: ladder.length > 0 ? ladder : [result.provider],
      provider: result.provider,
      answers: result.answers,
      ...(rulesBaseline ? { rulesBaseline } : {}),
      lowConfidence: result.lowConfidence,
      ...(result.escalatedFrom ? { escalatedFrom: result.escalatedFrom } : {}),
      cached: result.cached,
      latencyMs: result.latencyMs,
      ...(result.usage ? { usage: result.usage } : {}),
    });
  }
}
