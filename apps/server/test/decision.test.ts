import { existsSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { DecisionRecord, DecisionRequest, OverrideItem } from '@aegis/core';
import { BudgetGovernor } from '../src/budget/index.js';
import { DecisionEngine, computeDecisionStateHash } from '../src/decision/index.js';
import { resolveDataFilePath } from '../src/infra/index.js';
import { ClefClient } from '../src/providers/clef.js';
import { GeminiDecisionClient } from '../src/providers/gemini-decision.js';

function makeRequest(overrides?: Partial<DecisionRequest>): DecisionRequest {
  return {
    purpose: 'sentinel',
    state: {
      rain_mm_h: 42.14,
      observedAt: '2026-12-10T07:00:00Z',
      zone: 'musi-puranapul',
    },
    questions: {
      musi__danger: {
        type: 'score',
        instructions: 'Assess flood danger',
        criteria: ['Normal', 'Watch', 'Warning', 'Severe', 'Critical'],
      },
      musi__closure: {
        type: 'noul',
        instructions: 'Close corridor?',
      },
    },
    safeDefaults: {
      musi__danger: 3,
      musi__closure: true,
    },
    rules: () => ({
      musi__danger: { type: 'score', level: 3, probs: [0, 0, 0, 1, 0], confidence: 1 },
      musi__closure: { type: 'noul', p: 0.9, confidence: 0.9 },
    }),
    ...overrides,
  };
}

describe('DecisionEngine', () => {
  it('normalizes state (1dp, sorted keys, no timestamps) and hits 30m LRU cache', async () => {
    const clefFetch = vi.fn(() => {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            result: {
              answers: {
                musi__danger: {
                  type: 'score',
                  probabilities: [0, 0, 0.1, 0.8, 0.1],
                  confidence: 0.8,
                },
                musi__closure: { type: 'noul', noul: 0.92 },
              },
              usage: { total_input_tokens: 300 },
            },
          }),
          { status: 200 },
        ),
      );
    }) as unknown as typeof fetch;

    const engine = new DecisionEngine({
      clef: new ClefClient({ accountId: 'acc', apiToken: 'tok', fetchFn: clefFetch }),
    });

    const r1 = await engine.decide(makeRequest());
    expect(r1.cached).toBe(false);
    expect(r1.provider).toBe('clef-flash');
    expect(clefFetch).toHaveBeenCalledTimes(1);

    // Same logical state with different float noise (42.12 -> 42.1), key order, and timestamp
    const r2 = await engine.decide(
      makeRequest({
        state: {
          zone: 'musi-puranapul',
          rain_mm_h: 42.12,
          observedAt: '2026-12-10T07:05:00Z',
        },
      }),
    );
    expect(r2.cached).toBe(true);
    expect(clefFetch).toHaveBeenCalledTimes(1);
  });

  it('escalates only low-confidence or rules-disagreement subset to clef, and emits OverrideItem + safeDefault if still low', async () => {
    const records: DecisionRecord[] = [];
    const overrides: OverrideItem[] = [];

    const clefFetch = vi.fn((input: Parameters<typeof fetch>[0]) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('clef-flash')) {
        // musi__danger disagrees with rules (0 vs 3 -> diff 3 >= 2), musi__closure is confident
        return Promise.resolve(
          new Response(
            JSON.stringify({
              result: {
                answers: {
                  musi__danger: {
                    type: 'score',
                    probabilities: [0.85, 0.15, 0, 0, 0],
                    confidence: 0.85,
                  },
                  musi__closure: { type: 'noul', noul: 0.91 },
                },
              },
            }),
            { status: 200 },
          ),
        );
      }
      // Escalated clef still has low confidence (0.55 < 0.70) on musi__danger
      return Promise.resolve(
        new Response(
          JSON.stringify({
            result: {
              answers: {
                musi__danger: {
                  type: 'score',
                  probabilities: [0.1, 0.1, 0.55, 0.25, 0],
                  confidence: 0.55,
                },
              },
            },
          }),
          { status: 200 },
        ),
      );
    }) as unknown as typeof fetch;

    const engine = new DecisionEngine({
      clef: new ClefClient({ accountId: 'acc', apiToken: 'tok', fetchFn: clefFetch }),
      onRecord: (rec) => records.push(rec),
      onOverride: (ovr) => overrides.push(ovr),
    });

    const outcome = await engine.decide(makeRequest());
    expect(clefFetch).toHaveBeenCalledTimes(2);
    expect(outcome.escalatedFrom).toEqual(['musi__danger']);
    expect(outcome.lowConfidence).toEqual(['musi__danger']);
    expect(overrides).toHaveLength(1);
    expect(overrides[0]?.questionId).toBe('musi__danger');
    expect(overrides[0]?.safeDefault).toBe('3');
    // Safe default applied immediately to answer
    expect(outcome.answers.musi__danger).toMatchObject({ type: 'score', level: 3 });
    expect(records).toHaveLength(1);
    expect(records[0]?.ladder).toEqual(['clef-flash', 'clef']);
  });

  it('goes straight to clef when highStakes is true', async () => {
    const calledUrls: string[] = [];
    const clefFetch = vi.fn((input: Parameters<typeof fetch>[0]) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      calledUrls.push(url);
      return Promise.resolve(
        new Response(
          JSON.stringify({
            result: {
              answers: {
                release: {
                  type: 'choice',
                  choice: 'hold',
                  probabilities: { go: 0.1, hold: 0.85, escalate_human: 0.05 },
                  confidence: 0.85,
                },
              },
            },
          }),
          { status: 200 },
        ),
      );
    }) as unknown as typeof fetch;

    const engine = new DecisionEngine({
      clef: new ClefClient({ accountId: 'acc', apiToken: 'tok', fetchFn: clefFetch }),
    });

    const outcome = await engine.decide({
      purpose: 'commander',
      state: { pending: [{ id: 'req-1', route_max_danger: 3 }] },
      questions: {
        release: {
          type: 'choice',
          instructions: 'Release vehicle?',
          criteria: { go: 'go', hold: 'hold', escalate_human: 'escalate' },
        },
      },
      safeDefaults: { release: 'hold' },
      highStakes: true,
    });

    expect(outcome.provider).toBe('clef');
    expect(calledUrls[0]).toContain('@cf/cloudflare/clef');
    expect(calledUrls[0]).not.toContain('clef-flash');
  });

  it('falls back to gemini-decision-1 when Clef fails or budget is exhausted, and to rules when Gemini fails', async () => {
    const clefFailFetch = vi.fn(() =>
      Promise.resolve(new Response(JSON.stringify({ error: 'rate limit' }), { status: 429 })),
    ) as unknown as typeof fetch;

    const geminiOkFetch = vi.fn(() => {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            answers: {
              musi__danger: {
                type: 'score',
                probabilities: {
                  level_0: 0,
                  level_1: 0,
                  level_2: 0.1,
                  level_3: 0.85,
                  level_4: 0.05,
                },
                confidence: 0.85,
              },
              musi__closure: { type: 'noul', noul: 0.88 },
            },
            usageMetadata: { promptTokenCount: 120 },
          }),
          { status: 200 },
        ),
      );
    }) as unknown as typeof fetch;

    const engineWithGemini = new DecisionEngine({
      clef: new ClefClient({ accountId: 'acc', apiToken: 'tok', fetchFn: clefFailFetch }),
      geminiDecision: new GeminiDecisionClient({ apiKey: 'gem', fetchFn: geminiOkFetch }),
    });

    const resGem = await engineWithGemini.decide(makeRequest());
    expect(resGem.provider).toBe('gemini-decision-1');

    // Budget cap exhausted -> skips Clef, and Gemini fails -> falls back to rules (never throws)
    const budget = new BudgetGovernor({ cfDailyNeuronCap: 0 });
    const geminiFailFetch = vi.fn(() =>
      Promise.resolve(new Response(JSON.stringify({ error: 'down' }), { status: 500 })),
    ) as unknown as typeof fetch;

    const engineRules = new DecisionEngine({
      budget,
      clef: new ClefClient({ accountId: 'acc', apiToken: 'tok', fetchFn: clefFailFetch }),
      geminiDecision: new GeminiDecisionClient({ apiKey: 'gem', fetchFn: geminiFailFetch }),
    });

    const resRules = await engineRules.decide(makeRequest());
    expect(resRules.provider).toBe('rules');
    expect(resRules.answers.musi__danger).toMatchObject({ type: 'score', level: 3 });

    // Tier 4 rules fallback must NOT poison the 30-min cache across calls
    const resRules2 = await engineRules.decide(makeRequest());
    expect(resRules2.cached).toBe(false);
    expect(resRules2.provider).toBe('rules');
  });

  it('returns recorded fixture when stateHash matches data/clef-recorded', async () => {
    const req = makeRequest();
    const hash = computeDecisionStateHash(req.purpose, req.state, req.questions);
    const engine = new DecisionEngine({
      recordedDecisions: {
        [hash]: {
          musi__danger: { type: 'score', level: 3, probs: [0, 0, 0, 1, 0], confidence: 1 },
          musi__closure: { type: 'noul', p: 0.95, confidence: 0.95 },
        },
      },
    });

    const res = await engine.decide(req);
    expect(res.provider).toBe('recorded');
    expect(res.cached).toBe(true);
    expect(res.ladder).toEqual(['recorded']);
  });

  it('resolves data files from data/ regardless of cwd', () => {
    expect(existsSync(resolveDataFilePath('baked-routes.json'))).toBe(true);
    expect(existsSync(resolveDataFilePath('zones.json'))).toBe(true);
    expect(existsSync(resolveDataFilePath('eval/sentinel-golden.json'))).toBe(true);
  });
});
