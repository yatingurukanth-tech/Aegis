import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  CircuitBreaker,
  ProviderError,
  createLogger,
  errorEnvelope,
  fetchJson,
  getEnv,
  isProviderError,
  isRetryableCode,
  logger,
  parseEnv,
  resetEnvCache,
} from '../src/infra/index.js';

function makeFakeGoogleKey(): string {
  return `AIza${'DemoKeyForRedactionTest'.padEnd(35, '7')}`;
}

function makeFakeBearerHeader(): string {
  return `Bearer ${['tok', 'alpha', 'beta', 'gamma', 'delta12345'].join('-')}`;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  resetEnvCache();
});

describe('infra/errors', () => {
  it('classifies retryability accurately via isRetryableCode', () => {
    expect(isRetryableCode('network')).toBe(true);
    expect(isRetryableCode('rate_limit')).toBe(true);
    expect(isRetryableCode('upstream_5xx')).toBe(true);
    expect(isRetryableCode('timeout')).toBe(false);
    expect(isRetryableCode('timeout', true)).toBe(true);
    expect(isRetryableCode('auth')).toBe(false);
    expect(isRetryableCode('bad_request')).toBe(false);
    expect(isRetryableCode('schema')).toBe(false);
    expect(isRetryableCode('circuit_open')).toBe(false);
    expect(isRetryableCode('budget_exhausted')).toBe(false);
    expect(isRetryableCode('disabled')).toBe(false);
  });

  it('constructs ProviderError with metadata and cause', () => {
    const rootCause = new Error('ECONNRESET');
    const err = new ProviderError('upstream_5xx', 'clef-flash', undefined, {
      status: 503,
      cause: rootCause,
    });

    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(ProviderError);
    expect(isProviderError(err)).toBe(true);
    expect(err.name).toBe('ProviderError');
    expect(err.code).toBe('upstream_5xx');
    expect(err.provider).toBe('clef-flash');
    expect(err.status).toBe(503);
    expect(err.retryable).toBe(true);
    expect(err.cause).toBe(rootCause);
    expect(err.message).toContain('clef-flash');
    expect(err.message).toContain('503');
  });

  it('builds standardized API errorEnvelope payloads', () => {
    expect(errorEnvelope('RATE_LIMITED', 'Too many requests', 'req-42')).toEqual({
      error: {
        code: 'RATE_LIMITED',
        message: 'Too many requests',
        requestId: 'req-42',
      },
    });
  });
});

describe('infra/logger', () => {
  it('writes Cloud Logging JSON entries with severity, service, timestamp, and bound requestId', () => {
    const out: string[] = [];
    const errOut: string[] = [];
    const fixedNow = new Date('2026-04-01T12:00:00.000Z');

    const log = createLogger({
      level: 'DEBUG',
      now: () => fixedNow,
      stdout: (line) => out.push(line),
      stderr: (line) => errOut.push(line),
    });

    const reqLog = log.child({ requestId: 'req-123', agent: 'sentinel' });
    reqLog.debug('Debug trace', { zoneId: 'musi-puranapul' });
    reqLog.info('Decision completed', { latencyMs: 42 });
    reqLog.warn('Confidence low', { score: 0.61 });
    reqLog.error('Provider failed', { status: 502 });

    expect(out).toHaveLength(2);
    expect(errOut).toHaveLength(2);

    const infoParsed = JSON.parse(out[1] ?? '{}') as Record<string, unknown>;
    expect(infoParsed).toEqual({
      requestId: 'req-123',
      agent: 'sentinel',
      latencyMs: 42,
      severity: 'INFO',
      message: 'Decision completed',
      timestamp: '2026-04-01T12:00:00.000Z',
      service: 'aegis-swarm',
    });

    const errorParsed = JSON.parse(errOut[1] ?? '{}') as Record<string, unknown>;
    expect(errorParsed.severity).toBe('ERROR');
    expect(errorParsed.requestId).toBe('req-123');
    expect(errorParsed.status).toBe(502);
  });

  it('respects log severity thresholds and routes default logger to process streams', () => {
    const stdoutSpy = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockReturnValue(true);

    logger.debug('suppressed at default INFO level');
    expect(stdoutSpy).not.toHaveBeenCalled();

    logger.info('visible info');
    logger.warn('visible warning');
    expect(stdoutSpy).toHaveBeenCalledTimes(1);
    expect(stderrSpy).toHaveBeenCalledTimes(1);
  });

  it('redacts sensitive keys, inline AIza keys, Bearer tokens, and query params', () => {
    const out: string[] = [];
    const fakeKey = makeFakeGoogleKey();
    const fakeBearer = makeFakeBearerHeader();

    const log = createLogger({
      level: 'DEBUG',
      stdout: (line) => out.push(line),
      stderr: (line) => out.push(line),
    }).child({ apiKey: fakeKey, requestId: 'req-redact' });

    const circular: Record<string, unknown> = { label: 'node' };
    circular.self = circular;

    log.error(`Upstream call failed using ${fakeKey} and ${fakeBearer}`, {
      headers: {
        Authorization: fakeBearer,
        'x-custom': `leak=${fakeKey}`,
      },
      nested: {
        clientSecret: 'super-secret-value',
        dbPassword: 'super-secret-password',
        credentialBlob: 'secret-credential-blob',
        accessToken: 'tok-xyz',
        url: `https://routes.googleapis.com/directions/v2?key=${fakeKey}&alt=json`,
      },
      err: new Error(`Request rejected with ${fakeBearer}`),
      circular,
    });

    expect(out).toHaveLength(1);
    const rawLine = out[0] ?? '';
    expect(rawLine).not.toContain(fakeKey);
    expect(rawLine).not.toContain('alpha-beta-gamma');
    expect(rawLine).not.toContain('super-secret-value');
    expect(rawLine).not.toContain('super-secret-password');
    expect(rawLine).not.toContain('secret-credential-blob');
    expect(rawLine).not.toContain('tok-xyz');

    const parsed = JSON.parse(rawLine) as {
      apiKey: string;
      message: string;
      headers: Record<string, string>;
      nested: Record<string, string>;
      err: { message: string };
      circular: { self: string };
    };
    expect(parsed.apiKey).toBe('[REDACTED]');
    expect(parsed.headers.Authorization).toBe('[REDACTED]');
    expect(parsed.headers['x-custom']).toBe('leak=[REDACTED]');
    expect(parsed.nested.clientSecret).toBe('[REDACTED]');
    expect(parsed.nested.dbPassword).toBe('[REDACTED]');
    expect(parsed.nested.credentialBlob).toBe('[REDACTED]');
    expect(parsed.nested.accessToken).toBe('[REDACTED]');
    expect(parsed.nested.url).toBe(
      'https://routes.googleapis.com/directions/v2?key=[REDACTED]&alt=json',
    );
    expect(parsed.err.message).toBe('Request rejected with Bearer [REDACTED]');
    expect(parsed.circular.self).toBe('[Circular]');
  });
});

describe('infra/env', () => {
  it('treats missing or empty optional keys as undefined and marks providers off without crashing', () => {
    const parsed = parseEnv({
      PORT: '',
      CLOUDFLARE_ACCOUNT_ID: '',
      CLOUDFLARE_API_TOKEN: '   ',
      GEMINI_API_KEY: '',
      MAPS_API_KEY: undefined,
      GOOGLE_CLOUD_PROJECT: '',
      PERSISTENCE: '',
    });

    expect(parsed.PORT).toBe(8080);
    expect(parsed.MAP_PROVIDER).toBe('leaflet');
    expect(parsed.ROUTING_PROVIDER).toBe('auto');
    expect(parsed.PERSISTENCE).toBe('memory');
    expect(parsed.CLEF_CONFIDENCE_MIN).toBe(0.7);
    expect(parsed.CLEF_DAILY_NEURON_CAP).toBe(8000);
    expect(parsed.SESSION_DECISION_CAP).toBe(400);
    expect(parsed.SESSION_DECISIONS_PER_MIN).toBe(20);
    expect(parsed.HYDROGEN_SESSION_CAP).toBe(20);
    expect(parsed.ROUTES_DAILY_CAP).toBe(40);
    expect(parsed.CLOUDFLARE_ACCOUNT_ID).toBeUndefined();
    expect(parsed.CLOUDFLARE_API_TOKEN).toBeUndefined();
    expect(parsed.GEMINI_API_KEY).toBeUndefined();
    expect(parsed.MAPS_API_KEY).toBeUndefined();
    expect(parsed.providers).toEqual({
      clef: 'off',
      gemini: 'off',
      maps: 'off',
      openMeteo: 'on',
      firestore: 'off',
    });
  });

  it('requires both Cloudflare credentials for clef provider and activates providers when present', () => {
    const partial = parseEnv({
      CLOUDFLARE_ACCOUNT_ID: 'acct-123',
      CLOUDFLARE_API_TOKEN: '',
    });
    expect(partial.providers.clef).toBe('off');

    const full = parseEnv({
      NODE_ENV: 'production',
      PORT: '9090',
      LOG_LEVEL: 'warn',
      CLOUDFLARE_ACCOUNT_ID: 'acct-123',
      CLOUDFLARE_API_TOKEN: 'cf-tok-123',
      GEMINI_API_KEY: 'gem-key-123',
      MAPS_API_KEY: 'maps-key-123',
      PERSISTENCE: 'firestore',
      ROUTING_PROVIDER: 'google',
      SESSION_DECISIONS_PER_MIN: '30',
      HYDROGEN_SESSION_CAP: '15',
    });

    expect(full.PORT).toBe(9090);
    expect(full.LOG_LEVEL).toBe('WARNING');
    expect(full.ROUTING_PROVIDER).toBe('google');
    expect(full.SESSION_DECISIONS_PER_MIN).toBe(30);
    expect(full.HYDROGEN_SESSION_CAP).toBe(15);
    expect(full.providers).toEqual({
      clef: 'on',
      gemini: 'on',
      maps: 'on',
      openMeteo: 'on',
      firestore: 'on',
    });
  });

  it('caches env in getEnv and clears via resetEnvCache', () => {
    const prevPort = process.env.PORT;
    try {
      process.env.PORT = '8181';
      resetEnvCache();
      expect(getEnv().PORT).toBe(8181);

      process.env.PORT = '8282';
      expect(getEnv().PORT).toBe(8181);

      resetEnvCache();
      expect(getEnv().PORT).toBe(8282);
    } finally {
      if (prevPort === undefined) {
        delete process.env.PORT;
      } else {
        process.env.PORT = prevPort;
      }
      resetEnvCache();
    }
  });
});

describe('infra/circuit-breaker', () => {
  it('opens after threshold failures, transitions to half_open after cooldown, guards single probe, and recovers', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-04-01T00:00:00.000Z'));

    const breaker = new CircuitBreaker('clef-flash', {
      failureThreshold: 3,
      cooldownMs: 60_000,
    });

    expect(breaker.getState()).toBe('closed');
    expect(breaker.canExecute()).toBe(true);

    // 2 failures -> still closed; 1 success resets consecutive failures
    await expect(breaker.execute(() => Promise.reject(new Error('fail 1')))).rejects.toThrow(
      'fail 1',
    );
    await expect(breaker.execute(() => Promise.reject(new Error('fail 2')))).rejects.toThrow(
      'fail 2',
    );
    expect(breaker.getState()).toBe('closed');
    await expect(breaker.execute(() => Promise.resolve('ok'))).resolves.toBe('ok');
    expect(breaker.getConsecutiveFailures()).toBe(0);

    // 3 consecutive failures -> opens circuit
    for (let i = 0; i < 3; i += 1) {
      await expect(breaker.execute(() => Promise.reject(new Error('down')))).rejects.toThrow(
        'down',
      );
    }
    expect(breaker.getState()).toBe('open');
    expect(breaker.canExecute()).toBe(false);

    const skippedFn = vi.fn(() => Promise.resolve('never'));
    await expect(breaker.execute(skippedFn)).rejects.toMatchObject({
      code: 'circuit_open',
      provider: 'clef-flash',
    });
    expect(skippedFn).not.toHaveBeenCalled();

    // Before cooldown finishes, remains open
    vi.advanceTimersByTime(59_999);
    expect(breaker.getState()).toBe('open');
    expect(breaker.canExecute()).toBe(false);

    // Cooldown elapses -> half_open
    vi.advanceTimersByTime(1);
    expect(breaker.getState()).toBe('half_open');
    expect(breaker.canExecute()).toBe(true);

    // Single-probe guard in half_open
    let resolveProbe!: (value: string) => void;
    const probePromise = breaker.execute(
      () =>
        new Promise<string>((resolve) => {
          resolveProbe = resolve;
        }),
    );

    expect(breaker.canExecute()).toBe(false);
    await expect(breaker.execute(() => Promise.resolve('concurrent'))).rejects.toMatchObject({
      code: 'circuit_open',
      provider: 'clef-flash',
    });

    resolveProbe('recovered');
    await expect(probePromise).resolves.toBe('recovered');
    expect(breaker.getState()).toBe('closed');
    expect(breaker.canExecute()).toBe(true);
  });

  it('re-opens when half_open probe fails and supports reset()', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000);

    const breaker = new CircuitBreaker({
      name: 'open-meteo',
      failureThreshold: 2,
      cooldownMs: 30_000,
    });

    breaker.recordFailure();
    breaker.recordFailure();
    expect(breaker.getState()).toBe('open');

    vi.advanceTimersByTime(30_000);
    expect(breaker.getState()).toBe('half_open');

    await expect(breaker.execute(() => Promise.reject(new Error('probe failed')))).rejects.toThrow(
      'probe failed',
    );
    expect(breaker.getState()).toBe('open');
    expect(breaker.canExecute()).toBe(false);

    vi.advanceTimersByTime(30_000);
    expect(breaker.getState()).toBe('half_open');

    breaker.reset();
    expect(breaker.getState()).toBe('closed');
    expect(breaker.canExecute()).toBe(true);
  });
});

describe('infra/fetchJson', () => {
  it('retries 5xx, 429, and network errors with full-jitter exponential backoff', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError('socket hang up'))
      .mockResolvedValueOnce(jsonResponse({ error: 'busy' }, 429))
      .mockResolvedValueOnce(jsonResponse({ error: 'bad gateway' }, 502))
      .mockResolvedValueOnce(jsonResponse({ ok: true, count: 7 }, 200));

    const sleepMock = vi.fn(
      (ms: number) =>
        new Promise<void>((resolve) => {
          setTimeout(resolve, ms);
        }),
    );

    const randomValues = [0.5, 0.25, 0.75];
    let randomIndex = 0;

    const schema = z.object({ ok: z.boolean(), count: z.number() });
    const promise = fetchJson('https://example.test/api', {
      provider: 'open-meteo',
      retries: 3,
      baseDelayMs: 100,
      maxDelayMs: 300,
      schema,
      fetchFn: fetchMock,
      sleep: sleepMock,
      random: () => {
        const val = randomValues[randomIndex] ?? 0.5;
        randomIndex += 1;
        return val;
      },
    });

    // Attempt 0 fails immediately -> sleep 0.5 * min(300, 100 * 2^0) = 50ms
    await vi.advanceTimersByTimeAsync(50);
    // Attempt 1 (429) -> sleep 0.25 * min(300, 100 * 2^1) = 50ms
    await vi.advanceTimersByTimeAsync(50);
    // Attempt 2 (502) -> sleep 0.75 * min(300, 100 * 2^2) = 225ms (capped at 300)
    await vi.advanceTimersByTimeAsync(225);

    const result = await promise;
    expect(result).toEqual({
      data: { ok: true, count: 7 },
      status: 200,
      latencyMs: 325,
      attempts: 4,
    });
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(sleepMock.mock.calls.map((c) => c[0])).toEqual([50, 50, 225]);
  });

  it('times out without retrying by default when timeoutMs elapses', async () => {
    vi.useFakeTimers();

    const fetchMock = vi.fn<typeof fetch>(() => new Promise<Response>(() => {}));
    const promise = fetchJson('https://example.test/slow', {
      provider: 'clef-flash',
      timeoutMs: 2_500,
      retries: 3,
      fetchFn: fetchMock,
    });
    const rejection = expect(promise).rejects.toMatchObject({
      code: 'timeout',
      provider: 'clef-flash',
      retryable: false,
    });

    await vi.advanceTimersByTimeAsync(2_500);
    await rejection;
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('retries timeout only when retryOnTimeout is true and respects external AbortSignal', async () => {
    vi.useFakeTimers();

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(() => new Promise<Response>(() => {}))
      .mockResolvedValueOnce(jsonResponse({ ready: true }, 200));

    const promise = fetchJson('https://example.test/retry-timeout', {
      provider: 'clef',
      timeoutMs: 1_000,
      retries: 1,
      baseDelayMs: 50,
      retryOnTimeout: true,
      random: () => 1,
      fetchFn: fetchMock,
    });

    await vi.advanceTimersByTimeAsync(1_050);
    const res = await promise;
    expect(res.data).toEqual({ ready: true });
    expect(res.attempts).toBe(2);

    // External signal abort must map to timeout and NEVER retry
    const external = new AbortController();
    const abortFetch = vi.fn<typeof fetch>(() => new Promise<Response>(() => {}));
    const abortedPromise = fetchJson('https://example.test/aborted', {
      provider: 'clef',
      timeoutMs: 5_000,
      retries: 2,
      retryOnTimeout: true,
      signal: external.signal,
      fetchFn: abortFetch,
    });
    const abortedRejection = expect(abortedPromise).rejects.toMatchObject({
      code: 'timeout',
      provider: 'clef',
      retryable: false,
    });

    external.abort(new Error('cancelled by caller'));
    await abortedRejection;
    expect(abortFetch).toHaveBeenCalledTimes(1);
  });

  it('never retries 401, 403, 400, invalid JSON, or Zod schema mismatch', async () => {
    const cases: Array<{ response: () => Response; expectedCode: string }> = [
      { response: () => jsonResponse({ err: 'unauthorized' }, 401), expectedCode: 'auth' },
      { response: () => jsonResponse({ err: 'forbidden' }, 403), expectedCode: 'auth' },
      { response: () => jsonResponse({ err: 'bad input' }, 400), expectedCode: 'bad_request' },
      { response: () => new Response('not-json{', { status: 200 }), expectedCode: 'schema' },
      { response: () => jsonResponse({ wrongField: 123 }, 200), expectedCode: 'schema' },
    ];

    const schema = z.object({ ok: z.boolean() });

    for (const testCase of cases) {
      const fetchMock = vi.fn<typeof fetch>(() => Promise.resolve(testCase.response()));
      await expect(
        fetchJson('https://example.test/no-retry', {
          provider: 'gemini-decision-1',
          retries: 3,
          schema,
          fetchFn: fetchMock,
        }),
      ).rejects.toMatchObject({
        code: testCase.expectedCode,
        provider: 'gemini-decision-1',
        retryable: false,
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  });

  it('integrates with CircuitBreaker without counting retries twice or tripping on 400/schema', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);

    const breaker = new CircuitBreaker('google-routes', {
      failureThreshold: 2,
      cooldownMs: 30_000,
    });

    // 400 and schema errors should NOT trip the breaker
    const badReqFetch = vi.fn<typeof fetch>(() =>
      Promise.resolve(jsonResponse({ err: 'bad' }, 400)),
    );
    await expect(
      fetchJson('https://example.test/routes', {
        provider: 'google-routes',
        breaker,
        retries: 1,
        fetchFn: badReqFetch,
      }),
    ).rejects.toMatchObject({ code: 'bad_request' });
    expect(breaker.getState()).toBe('closed');
    expect(breaker.getConsecutiveFailures()).toBe(0);

    // 1st upstream failure with 2 retries -> counts as ONLY 1 failure on breaker
    const failingFetch = vi.fn<typeof fetch>(() =>
      Promise.resolve(jsonResponse({ err: '500' }, 500)),
    );
    const fail1 = fetchJson('https://example.test/routes', {
      provider: 'google-routes',
      breaker,
      retries: 2,
      baseDelayMs: 10,
      random: () => 0,
      fetchFn: failingFetch,
    });
    const fail1Assert = expect(fail1).rejects.toMatchObject({ code: 'upstream_5xx' });
    await vi.runAllTimersAsync();
    await fail1Assert;
    expect(failingFetch).toHaveBeenCalledTimes(3);
    expect(breaker.getConsecutiveFailures()).toBe(1);
    expect(breaker.getState()).toBe('closed');

    // 2nd upstream failure opens circuit
    const fail2 = fetchJson('https://example.test/routes', {
      provider: 'google-routes',
      breaker,
      retries: 0,
      fetchFn: failingFetch,
    });
    await expect(fail2).rejects.toMatchObject({ code: 'upstream_5xx' });
    expect(breaker.getState()).toBe('open');

    // Open breaker blocks fetch calls immediately
    const blockedFetch = vi.fn<typeof fetch>(() =>
      Promise.resolve(jsonResponse({ ok: true }, 200)),
    );
    await expect(
      fetchJson('https://example.test/routes', {
        provider: 'google-routes',
        breaker,
        fetchFn: blockedFetch,
      }),
    ).rejects.toMatchObject({ code: 'circuit_open', provider: 'google-routes' });
    expect(blockedFetch).not.toHaveBeenCalled();

    // After cooldown, half_open non-upstream 400 releases probe cleanly instead of jamming
    vi.advanceTimersByTime(30_000);
    expect(breaker.getState()).toBe('half_open');
    await expect(
      fetchJson('https://example.test/routes', {
        provider: 'google-routes',
        breaker,
        fetchFn: badReqFetch,
      }),
    ).rejects.toMatchObject({ code: 'bad_request' });
    expect(breaker.canExecute()).toBe(true);

    // Probe succeeds -> breaker closes
    const recoveredFetch = vi.fn<typeof fetch>(() =>
      Promise.resolve(jsonResponse({ route: 'safe' }, 200)),
    );
    const okRes = await fetchJson('https://example.test/routes', {
      provider: 'google-routes',
      breaker,
      fetchFn: recoveredFetch,
    });
    expect(okRes.data).toEqual({ route: 'safe' });
    expect(breaker.getState()).toBe('closed');
  });
});
