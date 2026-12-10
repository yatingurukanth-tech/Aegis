import { z } from 'zod';
import type { LogSeverity } from './logger.js';

export type ProviderStatus = 'on' | 'off';

export interface ProvidersAvailability {
  readonly clef: ProviderStatus;
  readonly gemini: ProviderStatus;
  readonly maps: ProviderStatus;
  readonly openMeteo: 'on';
  readonly firestore: ProviderStatus;
}

function emptyToUndefined(value: unknown): unknown {
  if (typeof value === 'string' && value.trim() === '') {
    return undefined;
  }
  return value;
}

function normalizeLogLevel(value: unknown): unknown {
  const cleaned = emptyToUndefined(value);
  if (typeof cleaned !== 'string') {
    return cleaned;
  }
  const upper = cleaned.trim().toUpperCase();
  return upper === 'WARN' ? 'WARNING' : upper;
}

const optionalSecret = z.preprocess(emptyToUndefined, z.string().trim().min(1).optional());

export const EnvSchema = z.object({
  NODE_ENV: z.preprocess(
    emptyToUndefined,
    z.enum(['development', 'test', 'production']).default('development'),
  ),
  PORT: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(65535).default(8080)),
  LOG_LEVEL: z.preprocess(
    normalizeLogLevel,
    z
      .enum(['DEBUG', 'INFO', 'WARNING', 'ERROR'] satisfies [LogSeverity, ...LogSeverity[]])
      .default('INFO'),
  ),
  CLOUDFLARE_ACCOUNT_ID: optionalSecret,
  CLOUDFLARE_API_TOKEN: optionalSecret,
  GEMINI_API_KEY: optionalSecret,
  MAPS_API_KEY: optionalSecret,
  GOOGLE_CLOUD_PROJECT: optionalSecret,
  MAP_PROVIDER: z.preprocess(
    emptyToUndefined,
    z.enum(['auto', 'google', 'leaflet']).default('leaflet'),
  ),
  ROUTING_PROVIDER: z.preprocess(
    emptyToUndefined,
    z.enum(['auto', 'google', 'osrm', 'baked']).default('auto'),
  ),
  PERSISTENCE: z.preprocess(emptyToUndefined, z.enum(['memory', 'firestore']).default('memory')),
  CLEF_CONFIDENCE_MIN: z.preprocess(
    emptyToUndefined,
    z.coerce.number().min(0.01).max(0.99).default(0.7),
  ),
  CLEF_DAILY_NEURON_CAP: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(0).default(8000),
  ),
  SESSION_DECISION_CAP: z.preprocess(emptyToUndefined, z.coerce.number().int().min(0).default(400)),
  SESSION_DECISIONS_PER_MIN: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(1).default(20),
  ),
  HYDROGEN_SESSION_CAP: z.preprocess(emptyToUndefined, z.coerce.number().int().min(0).default(20)),
  ROUTES_DAILY_CAP: z.preprocess(emptyToUndefined, z.coerce.number().int().min(0).default(40)),
});

export type ParsedEnv = z.infer<typeof EnvSchema>;

export interface AppEnv extends Readonly<ParsedEnv> {
  readonly providers: ProvidersAvailability;
}

let cachedEnv: AppEnv | null = null;

export function parseEnv(raw: Record<string, string | undefined> = process.env): AppEnv {
  const result = EnvSchema.safeParse(raw);
  if (!result.success) {
    const issues = result.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${issues}`);
  }

  const data = result.data;
  const providers: ProvidersAvailability = Object.freeze({
    clef: data.CLOUDFLARE_ACCOUNT_ID && data.CLOUDFLARE_API_TOKEN ? 'on' : 'off',
    gemini: data.GEMINI_API_KEY ? 'on' : 'off',
    maps: data.MAPS_API_KEY ? 'on' : 'off',
    openMeteo: 'on',
    firestore: data.PERSISTENCE === 'firestore' ? 'on' : 'off',
  });

  return Object.freeze({
    ...data,
    providers,
  });
}

export function getEnv(): AppEnv {
  cachedEnv ??= parseEnv(process.env);
  return cachedEnv;
}

export function resetEnvCache(): void {
  cachedEnv = null;
}
