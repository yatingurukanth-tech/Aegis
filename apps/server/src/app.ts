import crypto from 'node:crypto';
import { existsSync, realpathSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  APP_NAME,
  APP_VERSION,
  CommandSchema,
  CreateSessionRequestSchema,
  DEFAULT_MODES,
  type ErrorCode,
} from '@aegis/core';
import { Hono, type Context } from 'hono';
import { getMimeType } from 'hono/utils/mime';
import { streamSSE } from 'hono/streaming';
import {
  BudgetGovernor,
  TokenBucketRateLimiter,
  extractClientIp,
} from './budget/index.js';
import { DecisionEngine } from './decision/index.js';
import { type AppEnv, type Logger, createLogger, parseEnv } from './infra/index.js';
import { ClefClient } from './providers/clef.js';
import { GeminiDecisionClient } from './providers/gemini-decision.js';
import { HydrogenClient } from './providers/hydrogen.js';
import { OpenMeteoClient } from './providers/openmeteo.js';
import { RoutingService } from './routing/index.js';
import { SessionError, SessionManager, toCoreBudgetSnapshot } from './sessions/index.js';

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const MAX_API_BODY_BYTES = 64 * 1024;
const SSE_HEARTBEAT_MS = 15_000;

export interface CreateAppOptions {
  webDistDir?: string;
  env?: AppEnv;
  logger?: Logger;
  budget?: BudgetGovernor;
  rateLimiter?: TokenBucketRateLimiter;
  sessionManager?: SessionManager;
}

function resolveWebDistDir(explicitDir?: string): string {
  if (explicitDir) {
    return path.resolve(explicitDir);
  }

  const candidates = [
    path.resolve(MODULE_DIR, '../../../apps/web/dist'),
    path.resolve(process.cwd(), 'apps/web/dist'),
    path.resolve(process.cwd(), '../web/dist'),
  ];

  for (const candidate of candidates) {
    if (existsSync(path.join(candidate, 'index.html'))) {
      return candidate;
    }
  }

  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }

  return candidates[0] ?? path.resolve(process.cwd(), 'apps/web/dist');
}

function decodeRequestPath(rawPath: string): string | null {
  try {
    return decodeURIComponent(rawPath);
  } catch {
    return null;
  }
}

function hasSuspiciousPath(rawPath: string, rawUrl: string): boolean {
  let current = rawPath;
  for (let round = 0; round < 2; round += 1) {
    const decoded = decodeRequestPath(current);
    if (decoded === null) {
      return true;
    }
    if (decoded.includes('\0') || decoded.includes('\\')) {
      return true;
    }
    const segments = decoded.split('/');
    if (segments.some((segment) => segment === '..' || segment === '.')) {
      return true;
    }
    current = decoded;
  }

  return /%2e/i.test(rawUrl) || /%5c/i.test(rawUrl) || /%00/i.test(rawUrl);
}

function resolveSafeAssetPath(webDistDir: string, reqPath: string): string | null {
  const decoded = decodeRequestPath(reqPath);
  if (decoded === null || decoded.includes('\0') || decoded.includes('\\')) {
    return null;
  }

  const relativeReqPath = decoded.replace(/^\/+/, '');
  if (relativeReqPath.length === 0) {
    return null;
  }

  const segments = relativeReqPath.split('/');
  if (segments.some((segment) => segment === '..' || segment === '.')) {
    return null;
  }

  const rootResolved = path.resolve(webDistDir);
  if (!existsSync(rootResolved)) {
    return null;
  }

  const candidate = path.resolve(rootResolved, relativeReqPath);
  const relCheck = path.relative(rootResolved, candidate);
  if (relCheck.length === 0 || relCheck.startsWith('..') || path.isAbsolute(relCheck)) {
    return null;
  }

  if (!existsSync(candidate)) {
    return null;
  }

  const stats = statSync(candidate);
  if (!stats.isFile()) {
    return null;
  }

  const realRoot = realpathSync(rootResolved);
  const realCandidate = realpathSync(candidate);
  const realRel = path.relative(realRoot, realCandidate);
  if (realRel.length === 0 || realRel.startsWith('..') || path.isAbsolute(realRel)) {
    return null;
  }

  return realCandidate;
}

async function serveFile(
  c: Context,
  filePath: string,
  options?: { contentType?: string; cacheControl?: string },
): Promise<Response> {
  const buffer = await readFile(filePath);
  const contentType = options?.contentType ?? getMimeType(filePath) ?? 'application/octet-stream';

  c.header('Content-Type', contentType);
  c.header('Content-Length', String(buffer.byteLength));
  if (options?.cacheControl) {
    c.header('Cache-Control', options.cacheControl);
  }

  if (c.req.method === 'HEAD') {
    return c.body(null, 200);
  }

  return c.body(new Uint8Array(buffer), 200);
}

type AppVariables = {
  requestId: string;
};

type AppContext = Context<{ Variables: AppVariables }>;

function getRequestId(c: AppContext): string {
  return c.get('requestId') || c.req.header('x-request-id') || crypto.randomUUID();
}

function errorJson(
  c: AppContext,
  status: 400 | 404 | 409 | 413 | 429 | 500,
  code: ErrorCode,
  message: string,
  details?: unknown,
): Response {
  const requestId = getRequestId(c);
  return c.json(
    {
      error: {
        code,
        message,
        requestId,
        ...(details !== undefined ? { details } : {}),
      },
    },
    status,
  );
}

async function readJsonBodyWithLimit(
  c: AppContext,
  maxBytes: number,
): Promise<{ ok: true; data: unknown } | { ok: false; response: Response }> {
  const contentLength = c.req.header('content-length');
  if (contentLength !== undefined) {
    const parsed = Number.parseInt(contentLength, 10);
    if (Number.isFinite(parsed) && parsed > maxBytes) {
      return {
        ok: false,
        response: errorJson(
          c,
          413,
          'PAYLOAD_TOO_LARGE',
          `Request body exceeds ${String(maxBytes)} byte limit`,
        ),
      };
    }
  }

  const rawText = await c.req.text();
  if (Buffer.byteLength(rawText, 'utf8') > maxBytes) {
    return {
      ok: false,
      response: errorJson(
        c,
        413,
        'PAYLOAD_TOO_LARGE',
        `Request body exceeds ${String(maxBytes)} byte limit`,
      ),
    };
  }

  try {
    return { ok: true, data: rawText.length > 0 ? JSON.parse(rawText) : {} };
  } catch {
    return {
      ok: false,
      response: errorJson(c, 400, 'BAD_REQUEST', 'Invalid JSON body'),
    };
  }
}

export function createApp(options?: CreateAppOptions): Hono<{ Variables: AppVariables }> {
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
      canSpend: () => budget.canSpend('hydrogen_calls').allowed,
      record: () => {
        budget.record('hydrogen_calls');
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

  const app = new Hono<{ Variables: AppVariables }>();
  const webDistDir = resolveWebDistDir(options?.webDistDir);

  // Request ID, structured logging, and security headers
  app.use('*', async (c, next) => {
    const requestId = c.req.header('x-request-id') ?? crypto.randomUUID();
    c.set('requestId', requestId);
    const startMs = Date.now();

    await next();

    c.header('X-Request-Id', requestId);
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('X-Frame-Options', 'DENY');
    c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    c.header(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self' 'unsafe-inline' https://maps.googleapis.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: https://*.tile.openstreetmap.org https://maps.gstatic.com https://maps.googleapis.com; connect-src 'self' https://maps.googleapis.com;",
    );

    if (c.req.path.startsWith('/api/')) {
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

  app.get('/api/scenarios', (c) => {
    return c.json({ scenarios: sessionManager.listScenarios() });
  });

  app.get('/api/budget', (c) => {
    const sessionId = c.req.query('sessionId');
    return c.json(toCoreBudgetSnapshot(budget, sessionId));
  });

  app.post('/api/sessions', async (c) => {
    const bodyResult = await readJsonBodyWithLimit(c, MAX_API_BODY_BYTES);
    if (!bodyResult.ok) return bodyResult.response;

    const parsed = CreateSessionRequestSchema.safeParse(bodyResult.data);
    if (!parsed.success) {
      return errorJson(c, 400, 'VALIDATION_ERROR', 'Invalid session creation payload', parsed.error.issues);
    }

    const clientIp = extractClientIp(c.req.raw.headers);
    try {
      const snapshot = sessionManager.createSession({
        mode: parsed.data.mode,
        scenarioId: parsed.data.scenarioId,
        seed: parsed.data.seed,
        clientIp,
      });
      return c.json(
        {
          sessionId: snapshot.sessionId,
          mode: snapshot.mode,
          scenarioId: snapshot.scenarioId,
          seed: snapshot.seed,
          snapshot,
        },
        201,
      );
    } catch (err) {
      if (err instanceof SessionError) {
        return errorJson(c, err.status as 400 | 404 | 409 | 429, err.code, err.message);
      }
      throw err;
    }
  });

  app.get('/api/sessions/:id/snapshot', (c) => {
    const sessionId = c.req.param('id');
    try {
      return c.json(sessionManager.getSnapshot(sessionId));
    } catch (err) {
      if (err instanceof SessionError) {
        return errorJson(c, err.status as 404, err.code, err.message);
      }
      throw err;
    }
  });

  app.post('/api/sessions/:id/commands', async (c) => {
    const sessionId = c.req.param('id');
    const bodyResult = await readJsonBodyWithLimit(c, MAX_API_BODY_BYTES);
    if (!bodyResult.ok) return bodyResult.response;

    const parsed = CommandSchema.safeParse(bodyResult.data);
    if (!parsed.success) {
      return errorJson(c, 400, 'VALIDATION_ERROR', 'Invalid command payload', parsed.error.issues);
    }

    try {
      const snapshot = await sessionManager.executeCommand(sessionId, parsed.data);
      return c.json({ ok: true, snapshot });
    } catch (err) {
      if (err instanceof SessionError) {
        return errorJson(c, err.status as 400 | 404 | 409, err.code, err.message);
      }
      throw err;
    }
  });

  app.get('/api/sessions/:id/brief', async (c) => {
    const sessionId = c.req.param('id');
    try {
      const brief = await sessionManager.generateBrief(sessionId);
      return c.json(brief);
    } catch (err) {
      if (err instanceof SessionError) {
        return errorJson(c, err.status as 400 | 404, err.code, err.message);
      }
      throw err;
    }
  });

  app.get('/api/sessions/:id/stream', (c) => {
    const sessionId = c.req.param('id');
    try {
      sessionManager.getSnapshot(sessionId);
    } catch (err) {
      if (err instanceof SessionError) {
        return errorJson(c, err.status as 404, err.code, err.message);
      }
      throw err;
    }

    const lastEventId = c.req.header('last-event-id');
    c.header('Content-Type', 'text/event-stream; charset=utf-8');
    c.header('Cache-Control', 'no-cache, no-transform');
    c.header('Connection', 'keep-alive');
    c.header('Content-Encoding', 'identity');
    c.header('X-Accel-Buffering', 'no');

    return streamSSE(c, async (stream) => {
      let closed = false;
      let tail: Promise<void> = Promise.resolve();

      const enqueue = (fn: () => Promise<void>): void => {
        tail = tail.then(fn, fn);
      };

      const unsubscribe = sessionManager.subscribe(
        sessionId,
        (frame) => {
          if (closed) return;
          enqueue(async () => {
            if (closed) return;
            await stream.writeSSE({
              id: frame.id,
              event: frame.event,
              data: JSON.stringify(frame.data),
            });
          });
        },
        lastEventId,
      );

      const heartbeat = setInterval(() => {
        if (closed) return;
        enqueue(async () => {
          if (closed) return;
          await stream.write(': keepalive\n\n');
        });
      }, SSE_HEARTBEAT_MS);
      heartbeat.unref();

      await new Promise<void>((resolve) => {
        stream.onAbort(() => {
          closed = true;
          clearInterval(heartbeat);
          unsubscribe();
          resolve();
        });
      });
    });
  });

  app.all('/api', (c) => errorJson(c, 404, 'NOT_FOUND', 'Route not found'));
  app.all('/api/*', (c) => errorJson(c, 404, 'NOT_FOUND', 'Route not found'));

  app.on(['GET', 'HEAD'], '*', async (c, next) => {
    const reqPath = c.req.path;
    if (reqPath === '/healthz' || reqPath === '/api' || reqPath.startsWith('/api/')) {
      return next();
    }

    if (hasSuspiciousPath(reqPath, c.req.url)) {
      return errorJson(c, 404, 'NOT_FOUND', 'Route not found');
    }

    const assetPath = resolveSafeAssetPath(webDistDir, reqPath);
    if (assetPath !== null) {
      const isHtml = path.extname(assetPath).toLowerCase() === '.html';
      return serveFile(c, assetPath, {
        contentType: isHtml ? 'text/html; charset=utf-8' : undefined,
        cacheControl: reqPath.startsWith('/assets/')
          ? 'public, max-age=31536000, immutable'
          : isHtml
            ? 'no-cache'
            : undefined,
      });
    }

    if (reqPath.startsWith('/assets/')) {
      return errorJson(c, 404, 'NOT_FOUND', 'Route not found');
    }

    const indexPath = resolveSafeAssetPath(webDistDir, '/index.html');
    if (indexPath !== null) {
      return serveFile(c, indexPath, {
        contentType: 'text/html; charset=utf-8',
        cacheControl: 'no-cache',
      });
    }

    return next();
  });

  app.onError((err, c) => {
    logger.error('http.unhandled_error', {
      requestId: getRequestId(c),
      error: err instanceof Error ? err.message : String(err),
    });
    return errorJson(c, 500, 'INTERNAL_ERROR', 'Internal server error');
  });

  app.notFound((c) => errorJson(c, 404, 'NOT_FOUND', 'Route not found'));

  return app;
}
