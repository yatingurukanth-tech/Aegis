import { readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const WEB_ASSETS_DIR = path.resolve(TEST_DIR, '../../web/dist/assets');

describe('@aegis/server healthz and SPA serving', () => {
  it('returns 200 ok payload on GET /healthz', async () => {
    const app = createApp();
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
    const app = createApp();
    const res = await app.request('/');
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/demo');
  });

  it('serves SPA index.html for /demo and /live with 200', async () => {
    const app = createApp();

    for (const route of ['/demo', '/live']) {
      const res = await app.request(route);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
      const html = await res.text();
      expect(html).toContain('AEGIS SWARM');
    }
  });

  it('serves HEAD /demo without body', async () => {
    const app = createApp();
    const res = await app.request('/demo', { method: 'HEAD' });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(await res.text()).toBe('');
  });

  it('serves built JS asset from /assets/ with 200', async () => {
    const assetFiles = readdirSync(WEB_ASSETS_DIR).filter((name) => name.endsWith('.js'));
    expect(assetFiles.length).toBeGreaterThan(0);
    const jsFile = assetFiles[0];
    expect(jsFile).toBeDefined();
    if (!jsFile) {
      throw new Error('Expected at least one JS asset in apps/web/dist/assets');
    }

    const app = createApp();
    const res = await app.request(`/assets/${jsFile}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('javascript');
    const body = await res.text();
    expect(body.length).toBeGreaterThan(0);
  });

  it('returns 404 JSON (not SPA HTML) for unknown /api/* routes', async () => {
    const app = createApp();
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
    const app = createApp();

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
