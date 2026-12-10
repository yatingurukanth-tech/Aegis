import { CommandSchema, CreateSessionRequestSchema } from '@aegis/core';
import { streamSSE } from 'hono/streaming';
import { extractClientIp } from '../budget/index.js';
import type { SessionManager } from '../sessions/index.js';
import { VALID_ID_RE, errorJson, readJsonBodyWithLimit, type HttpApp } from './responses.js';

const MAX_API_BODY_BYTES = 64 * 1024;
const SSE_HEARTBEAT_MS = 15_000;

export function registerSessionRoutes(app: HttpApp, sessionManager: SessionManager): void {
  app.get('/api/scenarios', (c) => {
    return c.json({ scenarios: sessionManager.listScenarios() });
  });

  app.post('/api/sessions', async (c) => {
    const bodyResult = await readJsonBodyWithLimit(c, MAX_API_BODY_BYTES);
    if (!bodyResult.ok) return bodyResult.response;

    const parsed = CreateSessionRequestSchema.safeParse(bodyResult.data);
    if (!parsed.success) {
      return errorJson(
        c,
        400,
        'VALIDATION_ERROR',
        'Invalid session creation payload',
        parsed.error.issues,
      );
    }

    const clientIp = extractClientIp(c.req.raw.headers);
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
  });

  app.get('/api/sessions/:id/snapshot', (c) => {
    const sessionId = c.req.param('id');
    if (!VALID_ID_RE.test(sessionId)) {
      return errorJson(c, 400, 'VALIDATION_ERROR', 'Invalid sessionId format');
    }
    return c.json(sessionManager.getSnapshot(sessionId));
  });

  app.post('/api/sessions/:id/commands', async (c) => {
    const sessionId = c.req.param('id');
    if (!VALID_ID_RE.test(sessionId)) {
      return errorJson(c, 400, 'VALIDATION_ERROR', 'Invalid sessionId format');
    }
    const bodyResult = await readJsonBodyWithLimit(c, MAX_API_BODY_BYTES);
    if (!bodyResult.ok) return bodyResult.response;

    const parsed = CommandSchema.safeParse(bodyResult.data);
    if (!parsed.success) {
      return errorJson(c, 400, 'VALIDATION_ERROR', 'Invalid command payload', parsed.error.issues);
    }

    const snapshot = await sessionManager.executeCommand(sessionId, parsed.data);
    return c.json({ ok: true, snapshot });
  });

  app.get('/api/sessions/:id/brief', async (c) => {
    const sessionId = c.req.param('id');
    if (!VALID_ID_RE.test(sessionId)) {
      return errorJson(c, 400, 'VALIDATION_ERROR', 'Invalid sessionId format');
    }
    const brief = await sessionManager.generateBrief(sessionId);
    return c.json(brief);
  });

  app.get('/api/sessions/:id/stream', (c) => {
    const sessionId = c.req.param('id');
    if (!VALID_ID_RE.test(sessionId)) {
      return errorJson(c, 400, 'VALIDATION_ERROR', 'Invalid sessionId format');
    }
    sessionManager.getSnapshot(sessionId);

    const lastEventId = c.req.header('last-event-id');
    c.header('Content-Type', 'text/event-stream; charset=utf-8');
    c.header('Cache-Control', 'no-cache, no-transform');
    c.header('Connection', 'keep-alive');
    c.header('Content-Encoding', 'identity');
    c.header('X-Accel-Buffering', 'no');

    return streamSSE(c, async (stream) => {
      let closed = false;
      let tail: Promise<void> = Promise.resolve();
      let unsubscribe = () => {};
      const stopHeartbeat = (): void => {
        clearInterval(heartbeat);
      };

      const closeStream = (): void => {
        if (closed) return;
        closed = true;
        stopHeartbeat();
        unsubscribe();
      };

      const enqueue = (fn: () => Promise<void>): void => {
        tail = tail.then(fn, fn).catch(() => {
          closeStream();
        });
      };

      unsubscribe = sessionManager.subscribe(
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
          closeStream();
          resolve();
        });
      });
    });
  });
}
