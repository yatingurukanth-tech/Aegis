import { serve } from '@hono/node-server';
import { createApp } from './app.js';

const port = Number(process.env.PORT ?? 8080);
const app = createApp();

serve({ fetch: app.fetch, port }, (info) => {
  process.stdout.write(
    `${JSON.stringify({
      severity: 'INFO',
      message: 'AEGIS SWARM server listening',
      port: info.port,
    })}\n`,
  );
});
