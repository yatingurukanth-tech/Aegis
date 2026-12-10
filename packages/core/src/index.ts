import type { AppMode } from './schemas/index.js';

export const APP_NAME = 'aegis-swarm' as const;
export const APP_VERSION = '0.1.0' as const;
export const DEFAULT_MODES: readonly AppMode[] = ['demo', 'live'];

export * from './schemas/index.js';
export * from './utils/id.js';
export * from './utils/sanitize.js';
export * from './fixtures/mockServer.js';
export * from './geo/index.js';
export * from './data/seed.js';
export * from './rules/index.js';
export * from './inventory/index.js';
export * from './motion/index.js';
export * from './world/index.js';
export * from './scenarios/index.js';
export * from './bus/index.js';
export * from './agents/index.js';
