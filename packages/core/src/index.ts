import type { AppMode } from './schemas/index.js';

export const APP_NAME = 'aegis-swarm' as const;
export const APP_VERSION = '0.1.0' as const;
export const DEFAULT_MODES: readonly AppMode[] = ['demo', 'live'];

export * from './schemas/index.js';
export * from './utils/id.js';
export * from './utils/sanitize.js';
export * from './fixtures/mockServer.js';
