import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { createLogger, parseEnv } from './infra/index.js';

const env = parseEnv(process.env);
const logger = createLogger({ level: env.LOG_LEVEL, service: 'aegis-swarm' });
const app = createApp({ env, logger });

const server = serve({ fetch: app.fetch, port: env.PORT }, (info) => {
  logger.info('server.listening', { port: info.port });
});

const shutdown = (signal: string): void => {
  logger.info('server.shutdown', { signal });
  server.close(() => {
    process.exit(0);
  });
};

process.on('SIGTERM', () => {
  shutdown('SIGTERM');
});
process.on('SIGINT', () => {
  shutdown('SIGINT');
});
