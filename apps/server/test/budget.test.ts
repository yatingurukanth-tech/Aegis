import { describe, expect, it, vi } from 'vitest';
import {
  BudgetGovernor,
  MemoryBudgetStore,
  TokenBucketRateLimiter,
  estimateClefNeurons,
  extractClientIp,
  type BudgetLogger,
  type BudgetStore,
  type DailyCounters,
} from '../src/budget/index.js';

function createClock(isoOrMs: string | number): {
  now: () => number;
  set: (next: string | number) => void;
  advanceMs: (deltaMs: number) => void;
} {
  let currentMs = typeof isoOrMs === 'string' ? Date.parse(isoOrMs) : isoOrMs;
  return {
    now: () => currentMs,
    set: (next: string | number) => {
      currentMs = typeof next === 'string' ? Date.parse(next) : next;
    },
    advanceMs: (deltaMs: number) => {
      currentMs += deltaMs;
    },
  };
}

describe('estimateClefNeurons', () => {
  it('returns usage.neurons directly when provided', () => {
    expect(estimateClefNeurons('clef-flash', { neurons: 42, inputTokens: 99999 })).toBe(42);
    expect(estimateClefNeurons('clef', { neurons: 0, charCount: 4000 })).toBe(0);
    expect(estimateClefNeurons('clef-flash', { neurons: 5.5 })).toBe(5.5);
  });

  it('computes exact neurons from inputTokens using 02_CLEF_DECISION_SPEC §9 rates', () => {
    expect(estimateClefNeurons('clef-flash', { inputTokens: 1_000_000 })).toBe(3455);
    expect(estimateClefNeurons('clef', { inputTokens: 1_000_000 })).toBe(21818);
    expect(estimateClefNeurons('clef-flash', { inputTokens: 1500 })).toBeCloseTo(5.1825, 8);
    expect(estimateClefNeurons('clef', { inputTokens: 1500 })).toBeCloseTo(32.727, 8);
  });

  it('falls back to Math.ceil(charCount / 4) tokens when inputTokens is absent', () => {
    // 10 chars -> ceil(10 / 4) = 3 tokens
    expect(estimateClefNeurons('clef-flash', { charCount: 10 })).toBeCloseTo(
      (3 / 1_000_000) * 3455,
      10,
    );
    expect(estimateClefNeurons('clef', { charCount: 6000 })).toBeCloseTo(
      (1500 / 1_000_000) * 21818,
      8,
    );
    expect(estimateClefNeurons('clef-flash', {})).toBe(0);
    expect(estimateClefNeurons('clef-flash', { charCount: 0 })).toBe(0);
  });
});

describe('BudgetGovernor — day rollover', () => {
  it('resets cfNeuronsUsed on UTC midnight while preserving Pacific-day counters (PST)', () => {
    // 2026-12-10T23:30:00Z = 2026-12-10 15:30 PST
    const clock = createClock('2026-12-10T23:30:00.000Z');
    const governor = new BudgetGovernor({ now: clock.now });

    governor.record('cf_neurons', { amount: 1200 });
    governor.record('gemini_decisions', { amount: 7 });
    governor.record('hydrogen_calls', { amount: 3 });
    governor.record('maps_calls', { amount: 2 });

    const beforeRollover = governor.snapshot();
    expect(beforeRollover.utcDay).toBe('2026-12-10');
    expect(beforeRollover.ptDay).toBe('2026-12-10');
    expect(beforeRollover.cfNeuronsUsed).toBe(1200);

    // Cross UTC midnight -> 2026-12-11T00:05:00Z = 2026-12-10 16:05 PST
    clock.set('2026-12-11T00:05:00.000Z');
    const afterUtcRollover = governor.snapshot();

    expect(afterUtcRollover.utcDay).toBe('2026-12-11');
    expect(afterUtcRollover.ptDay).toBe('2026-12-10');
    expect(afterUtcRollover.cfNeuronsUsed).toBe(0);
    expect(afterUtcRollover.cfNeuronsRemainingPct).toBe(100);
    expect(afterUtcRollover.geminiDecisionsUsed).toBe(7);
    expect(afterUtcRollover.hydrogenCallsUsed).toBe(3);
    expect(afterUtcRollover.mapsCallsUsed).toBe(2);
  });

  it('resets Google counters on America/Los_Angeles midnight while preserving cfNeuronsUsed (PST & PDT)', () => {
    // 2026-12-11T07:55:00Z = 2026-12-10 23:55 PST
    const clock = createClock('2026-12-11T07:55:00.000Z');
    const governor = new BudgetGovernor({ now: clock.now });

    governor.record('cf_neurons', { amount: 500 });
    governor.record('gemini_decisions', { amount: 15 });
    governor.record('hydrogen_calls', { amount: 9 });
    governor.record('maps_calls', { amount: 4 });

    // Cross PST midnight -> 2026-12-11T08:05:00Z = 2026-12-11 00:05 PST
    clock.set('2026-12-11T08:05:00.000Z');
    const afterPstRollover = governor.snapshot();

    expect(afterPstRollover.utcDay).toBe('2026-12-11');
    expect(afterPstRollover.ptDay).toBe('2026-12-11');
    expect(afterPstRollover.cfNeuronsUsed).toBe(500);
    expect(afterPstRollover.geminiDecisionsUsed).toBe(0);
    expect(afterPstRollover.hydrogenCallsUsed).toBe(0);
    expect(afterPstRollover.mapsCallsUsed).toBe(0);

    // Also verify PDT (UTC-7 in July): 06:55Z is 23:55 PDT, 07:05Z is 00:05 PDT
    clock.set('2026-07-15T06:55:00.000Z');
    governor.record('cf_neurons', { amount: 100 });
    governor.record('gemini_decisions', { amount: 2 });
    expect(governor.snapshot().ptDay).toBe('2026-07-14');

    clock.set('2026-07-15T07:05:00.000Z');
    const afterPdtRollover = governor.snapshot();
    expect(afterPdtRollover.utcDay).toBe('2026-07-15');
    expect(afterPdtRollover.ptDay).toBe('2026-07-15');
    expect(afterPdtRollover.cfNeuronsUsed).toBe(100);
    expect(afterPdtRollover.geminiDecisionsUsed).toBe(0);
  });
});

describe('BudgetGovernor — daily and session caps', () => {
  it('enforces daily caps for cf_neurons, gemini_decisions, hydrogen_calls, and maps_calls', () => {
    const clock = createClock('2026-12-10T12:00:00.000Z');
    const governor = new BudgetGovernor({
      now: clock.now,
      cfDailyNeuronCap: 8000,
      geminiDailyDecisionCap: 10000,
      hydrogenDailyCap: 400,
      mapsDailyCap: 40,
    });

    // cf_neurons cap = 8000, including amount === undefined check
    expect(governor.canSpend('cf_neurons', { amount: 7999.5 }).allowed).toBe(true);
    governor.record('cf_neurons', { amount: 7999.5 });
    expect(governor.canSpend('cf_neurons').allowed).toBe(true);
    expect(governor.canSpend('cf_neurons', { amount: 1 }).allowed).toBe(false);
    governor.record('cf_neurons', { amount: 0.5 });
    expect(governor.canSpend('cf_neurons').allowed).toBe(false);
    expect(governor.snapshot().cfNeuronsRemainingPct).toBe(0);

    // gemini_decisions cap = 10000
    expect(governor.canSpend('gemini_decisions', { amount: 10000 }).allowed).toBe(true);
    governor.record('gemini_decisions', { amount: 10000 });
    expect(governor.canSpend('gemini_decisions').allowed).toBe(false);

    // hydrogen_calls cap = 400
    expect(governor.canSpend('hydrogen_calls', { amount: 400 }).allowed).toBe(true);
    governor.record('hydrogen_calls', { amount: 400 });
    expect(governor.canSpend('hydrogen_calls').allowed).toBe(false);

    // maps_calls cap = 40
    for (let i = 0; i < 40; i += 1) {
      expect(governor.canSpend('maps_calls').allowed).toBe(true);
      governor.record('maps_calls');
    }
    expect(governor.canSpend('maps_calls').allowed).toBe(false);
    expect(governor.snapshot().mapsCallsUsed).toBe(40);
  });

  it('enforces per-session 20/min rolling rate limit and 400 decision cap across cf + gemini', () => {
    const clock = createClock('2026-12-10T12:00:00.000Z');
    const governor = new BudgetGovernor({ now: clock.now });

    // Record 20 decisions in session s1 within 30s (15 cf_neurons + 5 gemini_decisions)
    for (let i = 0; i < 15; i += 1) {
      expect(governor.canSpend('cf_neurons', { amount: 5, sessionId: 's1' }).allowed).toBe(true);
      governor.record('cf_neurons', { amount: 5, sessionId: 's1' });
      clock.advanceMs(1000);
    }
    for (let i = 0; i < 5; i += 1) {
      expect(governor.canSpend('gemini_decisions', { sessionId: 's1' }).allowed).toBe(true);
      governor.record('gemini_decisions', { sessionId: 's1' });
      clock.advanceMs(1000);
    }

    // At t=+20s, 21st decision in s1 is rate-limited
    const blockedPerMin = governor.canSpend('cf_neurons', { amount: 5, sessionId: 's1' });
    expect(blockedPerMin.allowed).toBe(false);
    expect(blockedPerMin.reason).toContain('per-minute');
    expect(governor.canSpend('gemini_decisions', { sessionId: 's1' }).allowed).toBe(false);

    // Separate session s2 is unaffected
    expect(governor.canSpend('cf_neurons', { amount: 5, sessionId: 's2' }).allowed).toBe(true);

    // At t=+59.999s (only 59.999s since first call at t=0), still 20 calls in window
    clock.advanceMs(39_999);
    expect(governor.canSpend('cf_neurons', { amount: 5, sessionId: 's1' }).allowed).toBe(false);

    // Advance 1ms more -> t=+60.000s, earliest entry at t=0 is pruned
    clock.advanceMs(1);
    const snapBefore = governor.snapshot('s1');
    expect(snapBefore.session?.decisionsInLastMinute).toBe(19);
    expect(governor.canSpend('cf_neurons', { amount: 5, sessionId: 's1' }).allowed).toBe(true);

    // Drive s1 up to the 400-decision session cap across 20-call waves spaced 61s apart
    clock.advanceMs(61_000);
    for (let remaining = 380; remaining > 0; remaining -= 1) {
      if ((400 - remaining) % 20 === 0) {
        clock.advanceMs(61_000);
      }
      expect(governor.canSpend('gemini_decisions', { sessionId: 's1' }).allowed).toBe(true);
      governor.record('gemini_decisions', { sessionId: 's1' });
    }

    const snapAtCap = governor.snapshot('s1');
    expect(snapAtCap.session?.decisionsUsed).toBe(400);

    // Even after waiting 5 minutes, 401st decision in s1 is blocked by session cap
    clock.advanceMs(300_000);
    const blockedSession = governor.canSpend('cf_neurons', { amount: 5, sessionId: 's1' });
    expect(blockedSession.allowed).toBe(false);
    expect(blockedSession.reason).toContain('Session decision cap');

    // Clearing s1 frees the session counter while keeping daily counters intact
    governor.clearSession('s1');
    expect(governor.canSpend('cf_neurons', { amount: 5, sessionId: 's1' }).allowed).toBe(true);
    expect(governor.snapshot('s1').session?.decisionsUsed).toBe(0);
    expect(governor.snapshot().geminiDecisionsUsed).toBe(385);
  });

  it('enforces per-session hydrogen cap of 20', () => {
    const clock = createClock('2026-12-10T12:00:00.000Z');
    const governor = new BudgetGovernor({ now: clock.now });

    for (let i = 0; i < 20; i += 1) {
      expect(governor.canSpend('hydrogen_calls', { sessionId: 's1' }).allowed).toBe(true);
      governor.record('hydrogen_calls', { sessionId: 's1' });
    }

    const blocked = governor.canSpend('hydrogen_calls', { sessionId: 's1' });
    expect(blocked.allowed).toBe(false);
    expect(blocked.reason).toContain('Hydrogen');
    expect(governor.snapshot('s1').session?.hydrogenUsed).toBe(20);
    expect(governor.canSpend('hydrogen_calls', { sessionId: 's2' }).allowed).toBe(true);
  });
});

describe('BudgetGovernor — BudgetStore init and dirty flush', () => {
  it('loads matching day state on init and flushes only when dirty', async () => {
    const clock = createClock('2026-12-10T18:00:00.000Z');
    const memoryStore = new MemoryBudgetStore({
      utcDay: '2026-12-10',
      ptDay: '2026-12-10',
      cfNeuronsUsed: 250,
      geminiDecisionsUsed: 12,
      hydrogenCallsUsed: 4,
      mapsCallsUsed: 2,
    });

    const loadSpy = vi.spyOn(memoryStore, 'loadDayState');
    const saveSpy = vi.spyOn(memoryStore, 'saveDayState');

    const governor = new BudgetGovernor({ now: clock.now, store: memoryStore });
    await governor.init();

    expect(loadSpy).toHaveBeenCalledWith('2026-12-10', '2026-12-10');
    const initialSnap = governor.snapshot();
    expect(initialSnap.cfNeuronsUsed).toBe(250);
    expect(initialSnap.geminiDecisionsUsed).toBe(12);
    expect(initialSnap.hydrogenCallsUsed).toBe(4);
    expect(initialSnap.mapsCallsUsed).toBe(2);

    // Flush right after init / read-only calls should NOT persist
    governor.canSpend('cf_neurons', { amount: 10 });
    governor.snapshot();
    await governor.flush();
    expect(saveSpy).not.toHaveBeenCalled();

    // Recording marks dirty and flushes once
    governor.record('cf_neurons', { amount: 50 });
    await governor.flush();
    expect(saveSpy).toHaveBeenCalledTimes(1);
    expect(saveSpy).toHaveBeenLastCalledWith({
      utcDay: '2026-12-10',
      ptDay: '2026-12-10',
      cfNeuronsUsed: 300,
      geminiDecisionsUsed: 12,
      hydrogenCallsUsed: 4,
      mapsCallsUsed: 2,
    });

    // Subsequent flush without new records is a no-op
    await governor.flush();
    expect(saveSpy).toHaveBeenCalledTimes(1);

    // Simulate restart after UTC rollover (2026-12-11T01:00Z, still 2026-12-10 PT)
    clock.set('2026-12-11T01:00:00.000Z');
    const restarted = new BudgetGovernor({ now: clock.now, store: memoryStore });
    await restarted.init();
    const restartedSnap = restarted.snapshot();
    expect(restartedSnap.cfNeuronsUsed).toBe(0);
    expect(restartedSnap.geminiDecisionsUsed).toBe(12);
    expect(restartedSnap.hydrogenCallsUsed).toBe(4);
    expect(restartedSnap.mapsCallsUsed).toBe(2);
  });

  it('retains dirty flag and logs warning if BudgetStore.saveDayState fails', async () => {
    const clock = createClock('2026-12-10T18:00:00.000Z');
    const warnings: string[] = [];
    const logger: BudgetLogger = {
      info: () => undefined,
      warn: (msg) => {
        warnings.push(msg);
      },
    };
    let shouldFail = true;
    const savedStates: DailyCounters[] = [];
    const flakyStore: BudgetStore = {
      loadDayState: () => Promise.resolve(null),
      saveDayState: (state) => {
        if (shouldFail) {
          return Promise.reject(new Error('firestore unavailable'));
        }
        savedStates.push(state);
        return Promise.resolve();
      },
    };

    const governor = new BudgetGovernor({ now: clock.now, store: flakyStore, logger });
    governor.record('maps_calls');
    await governor.flush();

    expect(warnings).toHaveLength(1);
    expect(savedStates).toHaveLength(0);

    // Recovers on next flush because dirty flag was preserved
    shouldFail = false;
    await governor.flush();
    expect(savedStates).toHaveLength(1);
    expect(savedStates[0]?.mapsCallsUsed).toBe(1);
  });
});

describe('extractClientIp', () => {
  it('extracts the rightmost valid IP from X-Forwarded-For string or array headers', () => {
    expect(extractClientIp({ 'x-forwarded-for': '1.2.3.4, 5.6.7.8' })).toBe('5.6.7.8');
    expect(extractClientIp({ 'X-Forwarded-For': '203.0.113.1, 198.51.100.2' })).toBe(
      '198.51.100.2',
    );
    expect(extractClientIp({ 'x-forwarded-for': 'spoofed, 198.51.100.2, bad-entry, ' })).toBe(
      '198.51.100.2',
    );
    expect(extractClientIp({ 'x-forwarded-for': ['10.0.0.1, 192.0.2.1', '198.51.100.99'] })).toBe(
      '198.51.100.99',
    );
  });

  it('supports Fetch Headers and IPv6 addresses', () => {
    const headers = new Headers({
      'X-Forwarded-For': '::1, 2001:db8::42',
    });
    expect(extractClientIp(headers)).toBe('2001:db8::42');
  });

  it('returns fallbackIp or "unknown" when X-Forwarded-For is absent or invalid', () => {
    expect(extractClientIp({}, '127.0.0.1')).toBe('127.0.0.1');
    expect(extractClientIp({ 'x-forwarded-for': 'not-an-ip' }, '10.1.2.3')).toBe('10.1.2.3');
    expect(extractClientIp(new Headers())).toBe('unknown');
    expect(extractClientIp({}, '   ')).toBe('unknown');
  });
});

describe('TokenBucketRateLimiter', () => {
  it('allows burst up to capacity, computes retryAfterS on exhaustion, and refills over time', () => {
    const clock = createClock(1_000_000);
    const limiter = new TokenBucketRateLimiter({
      capacity: 30,
      refillPerMinute: 30,
      now: clock.now,
    });

    for (let i = 0; i < 30; i += 1) {
      const res = limiter.consume('198.51.100.1');
      expect(res.allowed).toBe(true);
      expect(res.remaining).toBe(29 - i);
      expect(res.retryAfterS).toBe(0);
    }

    // 31st request exhausted -> 0.5 tokens/s means 1 token takes 2s
    const exhausted = limiter.consume('198.51.100.1');
    expect(exhausted.allowed).toBe(false);
    expect(exhausted.remaining).toBe(0);
    expect(exhausted.retryAfterS).toBe(2);
    expect(exhausted.resetAtMs).toBe(1_060_000);

    // Another IP has its own independent bucket
    expect(limiter.consume('198.51.100.2').allowed).toBe(true);

    // Advance 1s -> 0.5 tokens refilled, still short of cost=1, retryAfterS=1
    clock.advanceMs(1000);
    const halfRefilled = limiter.consume('198.51.100.1');
    expect(halfRefilled.allowed).toBe(false);
    expect(halfRefilled.remaining).toBe(0);
    expect(halfRefilled.retryAfterS).toBe(1);

    // Advance 1s more -> 1.0 token available, request succeeds
    clock.advanceMs(1000);
    const refilled = limiter.consume('198.51.100.1');
    expect(refilled.allowed).toBe(true);
    expect(refilled.remaining).toBe(0);
    expect(refilled.retryAfterS).toBe(0);

    // Long idle refills up to capacity (never above 30)
    clock.advanceMs(180_000);
    const fullAgain = limiter.consume('198.51.100.1');
    expect(fullAgain.allowed).toBe(true);
    expect(fullAgain.remaining).toBe(29);
  });

  it('evicts stale buckets lazily and caps bucket map size at maxBuckets', () => {
    const clock = createClock(10_000);
    const limiter = new TokenBucketRateLimiter({
      capacity: 10,
      refillPerMinute: 10,
      maxBuckets: 3,
      staleTtlMs: 5_000,
      now: clock.now,
    });

    limiter.consume('198.51.100.1');
    limiter.consume('198.51.100.2');
    limiter.consume('198.51.100.3');
    expect(limiter.size).toBe(3);

    // Advance beyond staleTtlMs and refresh one IP; the 2 stale IPs get evicted on new insert
    clock.advanceMs(6_000);
    limiter.consume('198.51.100.2');
    limiter.consume('198.51.100.4');
    expect(limiter.size).toBe(2);

    // Fill to maxBuckets=3 without staleness; 4th triggers LRU eviction keeping size <= 3
    limiter.consume('198.51.100.5');
    expect(limiter.size).toBe(3);
    limiter.consume('198.51.100.6');
    expect(limiter.size).toBe(3);
  });
});
