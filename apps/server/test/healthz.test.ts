import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';

const asset = "export const title = 'AEGIS SWARM';";
let webDistDir: string;

beforeAll(async () => {
  webDistDir = await mkdtemp(path.join(tmpdir(), 'aegis-spa-'));
  const assets = path.join(webDistDir, 'assets');
  await mkdir(assets);
  await Promise.all([
    writeFile(path.join(webDistDir, 'index.html'), '<title>AEGIS SWARM</title>'),
    writeFile(path.join(assets, 'mission-test.js'), asset),
  ]);
});

afterAll(async () => {
  if (webDistDir) await rm(webDistDir, { recursive: true, force: true });
});

describe('@aegis/server healthz and SPA serving', () => {
  it('returns 200 ok payload on GET /healthz', async () => {
    const app = createApp({ webDistDir });
    const res = await app.request('/healthz');
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      status: string;
      service: string;
      version: string;
      persistence: string;
    };
    expect(body.status).toBe('ok');
    expect(body.service).toBe('aegis-swarm');
    expect(body.version).toBe('0.1.0');
    expect(body.persistence).toBe(process.env.PERSISTENCE ?? 'memory');
  });

  it('redirects GET / to /demo with 302', async () => {
    const app = createApp({ webDistDir });
    const res = await app.request('/');
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/demo');
  });

  it('serves SPA index.html for /demo and /live with 200', async () => {
    const app = createApp({ webDistDir });

    for (const route of ['/demo', '/live']) {
      const res = await app.request(route);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
      expect(res.headers.get('cache-control')).toBe('no-cache');
      const html = await res.text();
      expect(html).toContain('AEGIS SWARM');
    }
  });

  it('serves HEAD /demo without body', async () => {
    const app = createApp({ webDistDir });
    const res = await app.request('/demo', { method: 'HEAD' });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(await res.text()).toBe('');
  });

  it('serves a JavaScript asset with the production cache policy', async () => {
    const app = createApp({ webDistDir });
    const res = await app.request('/assets/mission-test.js');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('javascript');
    expect(res.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(await res.text()).toBe(asset);
  });

  it('returns 404 JSON (not SPA HTML) for unknown /api/* routes', async () => {
    const app = createApp({ webDistDir });
    const res = await app.request('/api/nonexistent');
    expect(res.status).toBe(404);
    expect(res.headers.get('content-type')).toContain('application/json');
    const body = (await res.json()) as {
      error: { code: string; message: string; requestId: string };
    };
    expect(body.error.code).toBe('NOT_FOUND');
    expect(body.error.message).toBe('Route not found');
    expect(body.error.requestId.length).toBeGreaterThan(0);
  });

  it('returns 404 JSON for missing /assets/* files and blocks traversal attempts', async () => {
    const app = createApp({ webDistDir });

    const missingAssetRes = await app.request('/assets/nonexistent.js');
    expect(missingAssetRes.status).toBe(404);
    expect(missingAssetRes.headers.get('content-type')).toContain('application/json');

    for (const badPath of ['/%252e%252e/package.json', '/%2e%2e%5cpackage.json']) {
      const res = await app.request(badPath);
      expect(res.status).toBe(404);
      expect(res.headers.get('content-type')).toContain('application/json');
    }

    const rootFileAttempt = await app.request('/package.json');
    expect(await rootFileAttempt.text()).not.toContain('"workspaces"');
  });
});
