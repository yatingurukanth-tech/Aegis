import crypto from 'node:crypto';
import { existsSync, realpathSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_NAME, APP_VERSION } from '@aegis/core';
import { Hono, type Context } from 'hono';
import { getMimeType } from 'hono/utils/mime';

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));

export interface CreateAppOptions {
  webDistDir?: string;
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

function notFoundJson(c: Context): Response {
  const requestId = c.req.header('x-request-id') ?? crypto.randomUUID();
  return c.json(
    {
      error: {
        code: 'NOT_FOUND',
        message: 'Route not found',
        requestId,
      },
    },
    404,
  );
}

export function createApp(options?: CreateAppOptions): Hono {
  const app = new Hono();
  const webDistDir = resolveWebDistDir(options?.webDistDir);

  app.get('/healthz', (c) => {
    return c.json({
      status: 'ok',
      service: APP_NAME,
      version: APP_VERSION,
      persistence: process.env.PERSISTENCE ?? 'memory',
    });
  });

  app.get('/', (c) => {
    return c.redirect('/demo', 302);
  });

  app.all('/api', (c) => {
    return notFoundJson(c);
  });

  app.all('/api/*', (c) => {
    return notFoundJson(c);
  });

  app.on(['GET', 'HEAD'], '*', async (c, next) => {
    const reqPath = c.req.path;
    if (reqPath === '/healthz' || reqPath === '/api' || reqPath.startsWith('/api/')) {
      return next();
    }

    if (hasSuspiciousPath(reqPath, c.req.url)) {
      return notFoundJson(c);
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
      return notFoundJson(c);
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

  app.notFound((c) => {
    return notFoundJson(c);
  });

  return app;
}
