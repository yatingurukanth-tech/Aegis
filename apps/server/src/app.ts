import { Hono } from 'hono';
import { APP_NAME, APP_VERSION } from '@aegis/core';

export function createApp(): Hono {
  const app = new Hono();

  app.get('/healthz', (c) => {
    return c.json({
      status: 'ok',
      service: APP_NAME,
      version: APP_VERSION,
      persistence: process.env.PERSISTENCE ?? 'memory',
    });
  });

  return app;
}
