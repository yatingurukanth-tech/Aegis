import crypto from 'node:crypto';
import type { ErrorCode } from '@aegis/core';
import type { Context, Hono } from 'hono';

type AppVariables = {
  requestId: string;
};

type HttpEnv = { Variables: AppVariables };
export type HttpApp = Hono<HttpEnv>;
type AppContext = Context<HttpEnv>;

export function getRequestId(c: AppContext): string {
  return c.get('requestId') || c.req.header('x-request-id') || crypto.randomUUID();
}

export function errorJson(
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

export async function readJsonBodyWithLimit(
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
