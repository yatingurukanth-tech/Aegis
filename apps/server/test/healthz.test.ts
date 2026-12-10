import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';

describe('@aegis/server healthz', () => {
  it('returns 200 ok payload', async () => {
    const app = createApp();
    const res = await app.request('/healthz');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: string; service: string };
    expect(body.status).toBe('ok');
    expect(body.service).toBe('aegis-swarm');
  });
});
