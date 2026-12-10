import crypto from 'node:crypto';
import { APP_NAME, APP_VERSION, DEFAULT_MODES } from '@aegis/core';
import { Hono } from 'hono';
import { BudgetGovernor, TokenBucketRateLimiter, extractClientIp } from './budget/index.js';
import { DecisionEngine } from './decision/index.js';
import { type AppEnv, type Logger, createLogger, parseEnv } from './infra/index.js';
import { ClefClient } from './providers/clef.js';
import { GeminiDecisionClient } from './providers/gemini-decision.js';
import { HydrogenClient } from './providers/hydrogen.js';
import { OpenMeteoClient } from './providers/openmeteo.js';
import { RoutingService } from './routing/index.js';
import { SessionError, SessionManager, toCoreBudgetSnapshot } from './sessions/index.js';

import { VALID_ID_RE, errorJson, getRequestId, type HttpApp } from './http/responses.js';
import { registerSessionRoutes } from './http/session-routes.js';
import { registerStaticWeb } from './http/static-web.js';

export interface CreateAppOptions {
  webDistDir?: string;
  env?: AppEnv;
  logger?: Logger;
  budget?: BudgetGovernor;
  rateLimiter?: TokenBucketRateLimiter;
  sessionManager?: SessionManager;
}

export function createApp(options?: CreateAppOptions): HttpApp {
  const env = options?.env ?? parseEnv(process.env);
  const logger =
    options?.logger ??
    createLogger({
      level: env.LOG_LEVEL,
      service: APP_NAME,
    });

  const budget =
    options?.budget ??
    new BudgetGovernor({
      cfDailyNeuronCap: env.CLEF_DAILY_NEURON_CAP,
      mapsDailyCap: env.ROUTES_DAILY_CAP,
      sessionDecisionCap: env.SESSION_DECISION_CAP,
      sessionDecisionsPerMin: env.SESSION_DECISIONS_PER_MIN,
      hydrogenSessionCap: env.HYDROGEN_SESSION_CAP,
      logger,
    });

  const rateLimiter =
    options?.rateLimiter ??
    new TokenBucketRateLimiter({
      capacity: 30,
      refillPerMinute: 30,
    });

  const clef =
    env.CLOUDFLARE_ACCOUNT_ID && env.CLOUDFLARE_API_TOKEN
      ? new ClefClient({
          accountId: env.CLOUDFLARE_ACCOUNT_ID,
          apiToken: env.CLOUDFLARE_API_TOKEN,
        })
      : undefined;

  const geminiDecision = env.GEMINI_API_KEY
    ? new GeminiDecisionClient({
        apiKey: env.GEMINI_API_KEY,
      })
    : undefined;

  const decisionEngine = new DecisionEngine({
    clef,
    geminiDecision,
    budget,
    confidenceMin: env.CLEF_CONFIDENCE_MIN,
  });

  const routing = new RoutingService({
    providerMode: env.ROUTING_PROVIDER,
    mapsApiKey: env.MAPS_API_KEY,
    budget,
  });

  const hydrogen = new HydrogenClient({
    apiKey: env.GEMINI_API_KEY,
    maxCallsPerSession: env.HYDROGEN_SESSION_CAP,
    logger,
    budgetHook: {
      canSpend: (meta) =>
        budget.canSpend(
          'hydrogen_calls',
          meta?.sessionId ? { sessionId: meta.sessionId } : undefined,
        ).allowed,
      record: (meta) => {
        budget.record(
          'hydrogen_calls',
          meta?.sessionId ? { sessionId: meta.sessionId } : undefined,
        );
      },
    },
  });

  const openMeteo = new OpenMeteoClient();

  const sessionManager =
    options?.sessionManager ??
    new SessionManager({
      budget,
      decisionEngine,
      routing,
      hydrogen,
      openMeteo,
      logger,
    });

  const app: HttpApp = new Hono();

  // Request ID, structured logging, and security headers
  const VALID_REQUEST_ID_RE = /^[A-Za-z0-9_.-]{1,64}$/;
  app.use('*', async (c, next) => {
    const rawReqId = c.req.header('x-request-id');
    const requestId =
      rawReqId !== undefined && VALID_REQUEST_ID_RE.test(rawReqId) ? rawReqId : crypto.randomUUID();
    c.set('requestId', requestId);
    const startMs = Date.now();

    await next();

    c.header('X-Request-Id', requestId);
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('X-Frame-Options', 'DENY');
    c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    c.header('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
    c.header(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self' https://maps.googleapis.com https://maps.gstatic.com; style-src 'self' https://fonts.googleapis.com 'unsafe-inline'; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: https://maps.gstatic.com https://maps.googleapis.com; connect-src 'self' https://maps.googleapis.com; object-src 'none'; base-uri 'self'; frame-ancestors 'none';",
    );

    if (c.req.path.startsWith('/api/')) {
      if (!c.req.path.endsWith('/stream')) {
        c.header('Cache-Control', 'no-store');
      }
      logger.info('http.request', {
        requestId,
        method: c.req.method,
        path: c.req.path,
        status: c.res.status,
        latencyMs: Date.now() - startMs,
      });
    }
  });

  // Per-IP rate limiter on /api/* (30 req/min/IP using rightmost X-Forwarded-For)
  app.use('/api/*', async (c, next) => {
    const clientIp = extractClientIp(c.req.raw.headers);
    const rl = rateLimiter.consume(clientIp);
    if (!rl.allowed) {
      c.header('Retry-After', String(Math.max(1, Math.ceil(rl.retryAfterS))));
      return c.json(
        {
          error: {
            code: 'RATE_LIMITED' as const,
            message: 'Rate limit exceeded (30 requests/min/IP)',
            requestId: c.get('requestId'),
          },
        },
        429,
      );
    }
    return next();
  });

  app.get('/healthz', (c) => {
    return c.json({
      status: 'ok',
      service: APP_NAME,
      version: APP_VERSION,
      persistence: env.PERSISTENCE,
    });
  });

  app.get('/', (c) => {
    return c.redirect('/demo', 302);
  });

  app.get('/api/config', (c) => {
    return c.json({
      mapsKey: env.MAP_PROVIDER === 'leaflet' ? undefined : env.MAPS_API_KEY,
      mapProvider: env.MAP_PROVIDER,
      modes: [...DEFAULT_MODES],
      flags: {
        clefEnabled: Boolean(clef),
        geminiEnabled: Boolean(geminiDecision),
      },
      version: APP_VERSION,
    });
  });

  app.get('/api/budget', (c) => {
    const sessionId = c.req.query('sessionId');
    if (sessionId !== undefined && !VALID_ID_RE.test(sessionId)) {
      return errorJson(c, 400, 'VALIDATION_ERROR', 'Invalid sessionId format');
    }
    return c.json(toCoreBudgetSnapshot(budget, sessionId));
  });

  registerSessionRoutes(app, sessionManager);

  app.all('/api', (c) => errorJson(c, 404, 'NOT_FOUND', 'Route not found'));
  app.all('/api/*', (c) => errorJson(c, 404, 'NOT_FOUND', 'Route not found'));

  registerStaticWeb(app, options?.webDistDir);

  app.onError((err, c) => {
    if (err instanceof SessionError) {
      return errorJson(c, err.status, err.code, err.message);
    }
    logger.error('http.unhandled_error', {
      requestId: getRequestId(c),
      error: err instanceof Error ? err.message : String(err),
    });
    return errorJson(c, 500, 'INTERNAL_ERROR', 'Internal server error');
  });

  app.notFound((c) => errorJson(c, 404, 'NOT_FOUND', 'Route not found'));

  return app;
}
