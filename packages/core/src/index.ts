import { z } from 'zod';

export const APP_NAME = 'aegis-swarm' as const;
export const APP_VERSION = '0.1.0' as const;

export const AppModeSchema = z.enum(['demo', 'live']);
export type AppMode = z.infer<typeof AppModeSchema>;

export const DEFAULT_MODES: readonly AppMode[] = ['demo', 'live'];
