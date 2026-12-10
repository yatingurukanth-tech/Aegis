import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { BudgetGovernor, TokenBucketRateLimiter } from '../src/budget/index.js';
import { DecisionEngine } from '../src/decision/index.js';
import { createLogger } from '../src/infra/index.js';
import { HydrogenClient } from '../src/providers/hydrogen.js';
import { OpenMeteoClient } from '../src/providers/openmeteo.js';
import { RoutingService } from '../src/routing/index.js';
import { SessionManager } from '../src/sessions/index.js';

function createTestHarness(opts?: { rateLimitCap?: number }) {
  const logger = createLogger({ level: 'ERROR', stdout: () => {}, stderr: () => {} });
  const budget = new BudgetGovernor({ logger });
  const decisionEngine = new DecisionEngine({ budget });
  const routing = new RoutingService({ providerMode: 'baked', bakedRoutes: [], budget });
  const hydrogen = new HydrogenClient({ logger });
  const sessionManager = new SessionManager({
    budget,
    decisionEngine,
    routing,
    hydrogen,
    logger,
  });
  const rateLimiter = new TokenBucketRateLimiter({
    capacity: opts?.rateLimitCap ?? 30,
    refillPerMinute: opts?.rateLimitCap ?? 30,
  });
  const app = createApp({
    logger,
    budget,
    rateLimiter,
    sessionManager,
  });
  return { app, sessionManager };
}

describe('Server REST, Security & SSE routes', () => {
  it('serves /healthz, /api/config, /api/scenarios, /api/budget with security headers', async () => {
    const { app, sessionManager } = createTestHarness();
    try {
      const health = await app.request('/healthz');
      expect(health.status).toBe(200);
      expect(health.headers.get('x-content-type-options')).toBe('nosniff');
      expect(health.headers.get('x-frame-options')).toBe('DENY');
      expect(health.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
      expect(health.headers.get('permissions-policy')).toContain('geolocation=()');
      const csp = health.headers.get('content-security-policy') ?? '';
      expect(csp).toContain("default-src 'self'");
      expect(csp).not.toContain("script-src 'self' 'unsafe-inline'");

      const cfg = await app.request('/api/config');
      expect(cfg.status).toBe(200);
      const cfgJson = (await cfg.json()) as { mapProvider: string; modes: string[] };
      expect(cfgJson.modes).toEqual(['demo', 'live']);

      const scenarios = await app.request('/api/scenarios');
      expect(scenarios.status).toBe(200);
      const scenJson = (await scenarios.json()) as { scenarios: Array<{ id: string }> };
      expect(scenJson.scenarios.some((s) => s.id === 'cloudburst')).toBe(true);

      const budgetRes = await app.request('/api/budget');
      expect(budgetRes.status).toBe(200);
    } finally {
      sessionManager.dispose();
    }
  });

  it('creates sessions, enforces 3/IP limit, and returns 404/400/413 envelopes', async () => {
    const { app, sessionManager } = createTestHarness();
    try {
      const headers = {
        'content-type': 'application/json',
        'x-forwarded-for': '1.1.1.1, 203.0.113.50',
      };

      // Create 3 sessions from same rightmost IP
      for (let i = 0; i < 3; i += 1) {
        const res = await app.request('/api/sessions', {
          method: 'POST',
          headers,
          body: JSON.stringify({ mode: 'demo' }),
        });
        expect(res.status).toBe(201);
      }

      // 4th session from same rightmost IP -> 429
      const fourth = await app.request('/api/sessions', {
        method: 'POST',
        headers,
        body: JSON.stringify({ mode: 'demo' }),
      });
      expect(fourth.status).toBe(429);
      const fourthJson = (await fourth.json()) as { error: { code: string; requestId: string } };
      expect(fourthJson.error.code).toBe('RATE_LIMITED');
      expect(fourthJson.error.requestId).toBeTruthy();

      // Missing session -> 404
      const missing = await app.request('/api/sessions/sess_missing/snapshot');
      expect(missing.status).toBe(404);
      const missingJson = (await missing.json()) as { error: { code: string } };
      expect(missingJson.error.code).toBe('SESSION_NOT_FOUND');

      // Body > 64KB -> 413
      const huge = await app.request('/api/sessions', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '198.51.100.2' },
        body: JSON.stringify({ mode: 'demo', pad: 'x'.repeat(70 * 1024) }),
      });
      expect(huge.status).toBe(413);
      const hugeJson = (await huge.json()) as { error: { code: string } };
      expect(hugeJson.error.code).toBe('PAYLOAD_TOO_LARGE');

      // Invalid command -> 400
      const liveSess = await app.request('/api/sessions', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '198.51.100.3' },
        body: JSON.stringify({ mode: 'live' }),
      });
      expect(liveSess.status).toBe(201);
      const liveJson = (await liveSess.json()) as { sessionId: string };

      // Demo-only command in live mode -> 400 DEMO_ONLY_COMMAND
      const demoCmdInLive = await app.request(`/api/sessions/${liveJson.sessionId}/commands`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '198.51.100.3' },
        body: JSON.stringify({ type: 'set_rain', rainMmH: 50 }),
      });
      expect(demoCmdInLive.status).toBe(400);
      const demoCmdJson = (await demoCmdInLive.json()) as { error: { code: string } };
      expect(demoCmdJson.error.code).toBe('DEMO_ONLY_COMMAND');
    } finally {
      sessionManager.dispose();
    }
  });

  it('enforces per-IP 30 req/min rate limit using rightmost X-Forwarded-For', async () => {
    const { app, sessionManager } = createTestHarness({ rateLimitCap: 2 });
    try {
      const spoofedLeft = { 'x-forwarded-for': '10.0.0.1, 198.51.100.77' };
      const r1 = await app.request('/api/config', { headers: spoofedLeft });
      const r2 = await app.request('/api/config', { headers: spoofedLeft });
      const r3 = await app.request('/api/config', {
        headers: { 'x-forwarded-for': '9.9.9.9, 198.51.100.77' },
      });
      expect(r1.status).toBe(200);
      expect(r2.status).toBe(200);
      expect(r3.status).toBe(429);

      // Different rightmost IP still allowed
      const otherIp = await app.request('/api/config', {
        headers: { 'x-forwarded-for': '10.0.0.1, 198.51.100.88' },
      });
      expect(otherIp.status).toBe(200);
    } finally {
      sessionManager.dispose();
    }
  });

  it('streams SSE snapshot and supports Last-Event-ID replay without compression', async () => {
    const { app, sessionManager } = createTestHarness();
    try {
      const world = sessionManager.createSession({ mode: 'demo', clientIp: '127.0.0.1' });

      // Generate events in ring buffer before connecting
      await sessionManager.stepSession(world.sessionId, 0.25);
      await sessionManager.executeCommand(world.sessionId, { type: 'pause' });

      const controller = new AbortController();
      const res = await app.request(`/api/sessions/${world.sessionId}/stream`, {
        headers: { 'last-event-id': '0' },
        signal: controller.signal,
      });
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('text/event-stream');
      expect(res.headers.get('content-encoding')).toBe('identity');

      const reader = res.body?.getReader();
      expect(reader).toBeDefined();
      const decoder = new TextDecoder();
      let collected = '';
      if (reader) {
        const chunk = (await reader.read()) as { value?: Uint8Array };
        collected += decoder.decode(chunk.value);
        controller.abort();
      }
      expect(collected).toContain('event: snapshot');
    } finally {
      sessionManager.dispose();
    }
  });

  it('serves on-demand brief, handles create_request & resolve_override conflicts, and blocks path traversal', async () => {
    const { app, sessionManager } = createTestHarness();
    try {
      const world = sessionManager.createSession({ mode: 'demo', clientIp: '127.0.0.1' });

      const briefRes = await app.request(`/api/sessions/${world.sessionId}/brief`);
      expect(briefRes.status).toBe(200);
      const briefJson = (await briefRes.json()) as { headline: string; bullets: string[] };
      expect(briefJson.headline.length).toBeGreaterThan(0);

      // Inject a Level 4 hazard on Uppal Nala corridor so Commander escalates an override
      const injectRes = await app.request(`/api/sessions/${world.sessionId}/commands`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          type: 'inject_hazard',
          zoneId: 'uppal-nala',
          level: 4,
        }),
      });
      expect(injectRes.status).toBe(200);

      const reqRes = await app.request(`/api/sessions/${world.sessionId}/commands`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          type: 'create_request',
          campId: 'camp-uppal',
          priority: 'high',
          items: { water_l: 1000 },
          note: 'Route test request',
        }),
      });
      expect(reqRes.status).toBe(200);

      // Verify 200 resolve + 409 conflict on repeat resolution (never silently skipped)
      const snap = sessionManager.getSnapshot(world.sessionId);
      const pendingOvr = snap.overrides.find((o) => o.status === 'pending');
      expect(pendingOvr).toBeDefined();
      if (!pendingOvr) return;

      const resolve1 = await app.request(`/api/sessions/${world.sessionId}/commands`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          type: 'resolve_override',
          overrideId: pendingOvr.id,
          resolution: 'approved',
        }),
      });
      expect(resolve1.status).toBe(200);

      const resolve2 = await app.request(`/api/sessions/${world.sessionId}/commands`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          type: 'resolve_override',
          overrideId: pendingOvr.id,
          resolution: 'held',
        }),
      });
      expect(resolve2.status).toBe(409);

      const traversal = await app.request('/..%5cpackage.json');
      expect(traversal.status).toBe(404);

      const missingAsset = await app.request('/assets/nonexistent.js');
      expect(missingAsset.status).toBe(404);
    } finally {
      sessionManager.dispose();
    }
  });

  it('propagates live Open-Meteo cell-* telemetry into zoneStates in /live mode', async () => {
    const fixturePath = fileURLToPath(
      new URL('../../../packages/core/test/fixtures/openmeteo-sample.json', import.meta.url),
    );
    const fixture = JSON.parse(readFileSync(fixturePath, 'utf8')) as {
      forecast: Array<Record<string, unknown>>;
      flood: unknown[];
    };
    // Inject elevated rain into centre cell (index 1)
    const patchedForecast = fixture.forecast.map((cell, idx) =>
      idx === 1 ? { ...cell, current: { ...(cell.current as object), precipitation: 22.5 } } : cell,
    );
    const fetchMock = vi.fn((input: Parameters<typeof fetch>[0]) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('flood-api')) {
        return Promise.resolve(new Response(JSON.stringify(fixture.flood), { status: 200 }));
      }
      return Promise.resolve(new Response(JSON.stringify(patchedForecast), { status: 200 }));
    }) as unknown as typeof fetch;

    const logger = createLogger({ level: 'ERROR', stdout: () => {}, stderr: () => {} });
    const budget = new BudgetGovernor({ logger });
    const decisionEngine = new DecisionEngine({ budget });
    const routing = new RoutingService({ providerMode: 'baked', bakedRoutes: [], budget });
    const hydrogen = new HydrogenClient({ logger });
    const openMeteo = new OpenMeteoClient({ fetchFn: fetchMock });
    const manager = new SessionManager({
      budget,
      decisionEngine,
      routing,
      hydrogen,
      openMeteo,
      logger,
    });
    try {
      const session = manager.createSession({ mode: 'live', clientIp: '127.0.0.1' });
      const snap = await manager.stepSession(session.sessionId, 0.25);
      expect(snap.weatherObs['cell-centre']?.rainMmH).toBe(22.5);
      expect(snap.zoneStates['musi-puranapul']?.rainMmH).toBe(22.5);
    } finally {
      manager.dispose();
    }
  });

  it('rejects malformed sessionId and oversized chunked streams without Content-Length', async () => {
    const { app, sessionManager } = createTestHarness();
    try {
      const badBudget = await app.request('/api/budget?sessionId=bad$id');
      expect(badBudget.status).toBe(400);

      const badSession = await app.request('/api/sessions/bad$id/snapshot');
      expect(badSession.status).toBe(400);

      // Stream >64KB without Content-Length header -> must abort with 413 PAYLOAD_TOO_LARGE
      const encoder = new TextEncoder();
      const oversizedStream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode(`{"mode":"demo","pad":"${'a'.repeat(70_000)}"}`));
          controller.close();
        },
      });
      const res = await app.request('/api/sessions', {
        method: 'POST',
        body: oversizedStream,
        duplex: 'half',
      });
      expect(res.status).toBe(413);
    } finally {
      sessionManager.dispose();
    }
  });
});
