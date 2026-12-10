import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(MODULE_DIR, '../..');
export const FIXTURES_DIR = path.resolve(REPO_ROOT, 'packages/core/test/fixtures');
export const MAX_FIXTURES_TOTAL_BYTES = 50 * 1024;
export const DEFAULT_MAX_PROBE_CALLS = 6;

export type ProbeProvider = 'openmeteo' | 'clef' | 'gemini' | 'maps';

export interface ProbeEndpointResult {
  provider: ProbeProvider;
  endpoint: string;
  status: 'ok' | 'skipped' | 'error';
  httpStatus?: number;
  latencyMs?: number;
  reason?: string;
  fixtureFile?: string;
  fixtureBytes?: number;
}

export interface CallBudget {
  readonly maxCalls: number;
  usedCalls: number;
}

export function createCallBudget(maxCalls: number = DEFAULT_MAX_PROBE_CALLS): CallBudget {
  return { maxCalls, usedCalls: 0 };
}

export function hasCallBudget(budget: CallBudget, needed: number = 1): boolean {
  return budget.usedCalls + needed <= budget.maxCalls;
}

export function consumeCallBudget(budget: CallBudget, count: number = 1): boolean {
  if (!hasCallBudget(budget, count)) {
    return false;
  }
  budget.usedCalls += count;
  return true;
}

const SECRET_ENV_KEYS = [
  'CLOUDFLARE_ACCOUNT_ID',
  'CLOUDFLARE_API_TOKEN',
  'GEMINI_API_KEY',
  'MAPS_API_KEY',
] as const;

const SENSITIVE_KEY_RE =
  /(authorization|x-goog-api-key|x-api-key|api[_-]?key|token|secret|password|cookie|set-cookie|request[_-]?headers)/i;

const SECRET_STRING_PATTERNS: readonly { regex: RegExp; replacement: string }[] = [
  { regex: /AIza[0-9A-Za-z_-]{15,}/g, replacement: '[REDACTED_GOOGLE_KEY]' },
  { regex: /Bearer\s+[A-Za-z0-9._-]{16,}/gi, replacement: 'Bearer [REDACTED]' },
  {
    regex: /\b(ghp_[A-Za-z0-9]{10,}|github_pat_[A-Za-z0-9_]{10,})\b/g,
    replacement: '[REDACTED_GH_TOKEN]',
  },
  { regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g, replacement: '[REDACTED_PRIVATE_KEY]' },
];

export function parseDotEnvText(rawText: string): Record<string, string> {
  const parsed: Record<string, string> = {};
  const lines = rawText.split(/\r?\n/);

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed.length === 0 || trimmed.startsWith('#')) {
      continue;
    }

    const normalized = trimmed.startsWith('export ')
      ? trimmed.slice('export '.length).trim()
      : trimmed;
    const eqIdx = normalized.indexOf('=');
    if (eqIdx <= 0) {
      continue;
    }

    const key = normalized.slice(0, eqIdx).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
      continue;
    }

    let value = normalized.slice(eqIdx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    }

    parsed[key] = value;
  }

  return parsed;
}

export function loadEnv(customEnvPath?: string): Record<string, string | undefined> {
  const envPath = customEnvPath ? path.resolve(customEnvPath) : path.resolve(REPO_ROOT, '.env');
  const fileValues = existsSync(envPath) ? parseDotEnvText(readFileSync(envPath, 'utf8')) : {};
  const merged: Record<string, string | undefined> = { ...fileValues };

  for (const [key, val] of Object.entries(process.env)) {
    if (val !== undefined && val.length > 0) {
      merged[key] = val;
    } else if (!(key in merged)) {
      merged[key] = val;
    }
  }

  return merged;
}

export function collectSecretValues(env: Record<string, string | undefined>): string[] {
  const values: string[] = [];
  for (const key of SECRET_ENV_KEYS) {
    const val = env[key]?.trim();
    if (val && val.length >= 6) {
      values.push(val);
    }
  }
  return values;
}

function sanitizeString(input: string, secretValues: readonly string[]): string {
  let out = input;
  for (const secret of secretValues) {
    if (secret.length >= 6 && out.includes(secret)) {
      out = out.split(secret).join('[REDACTED_SECRET]');
    }
  }
  for (const pattern of SECRET_STRING_PATTERNS) {
    pattern.regex.lastIndex = 0;
    out = out.replace(pattern.regex, pattern.replacement);
  }
  return out;
}

export function sanitizeResponse(value: unknown, secretValues: readonly string[] = []): unknown {
  if (typeof value === 'string') {
    return sanitizeString(value, secretValues);
  }
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeResponse(item, secretValues));
  }

  const out: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    if (SENSITIVE_KEY_RE.test(key)) {
      out[key] = '[REDACTED]';
      continue;
    }
    out[key] = sanitizeResponse(child, secretValues);
  }
  return out;
}

export function logStructured(
  severity: 'INFO' | 'WARNING' | 'ERROR',
  event: string,
  details: Record<string, unknown> = {},
  secretValues: readonly string[] = [],
): void {
  const sanitized = sanitizeResponse(details, secretValues);
  const record = {
    timestamp: new Date().toISOString(),
    severity,
    event,
    ...(typeof sanitized === 'object' && sanitized !== null && !Array.isArray(sanitized)
      ? sanitized
      : { data: sanitized }),
  };
  process.stdout.write(`${JSON.stringify(record)}\n`);
}

function computeExistingFixtureBytes(excludeFilename: string): number {
  if (!existsSync(FIXTURES_DIR)) {
    return 0;
  }
  let total = 0;
  for (const entry of readdirSync(FIXTURES_DIR)) {
    if (entry === excludeFilename || !entry.endsWith('.json')) {
      continue;
    }
    const full = path.join(FIXTURES_DIR, entry);
    const st = statSync(full);
    if (st.isFile()) {
      total += st.size;
    }
  }
  return total;
}

export function writeSanitizedFixture(
  filename: string,
  payload: unknown,
  secretValues: readonly string[] = [],
): { filePath: string; bytes: number; totalBytes: number } {
  if (!/^[a-z0-9._-]+\.json$/i.test(filename) || filename.includes('..')) {
    throw new Error(`Invalid fixture filename: ${filename}`);
  }

  const sanitized = sanitizeResponse(payload, secretValues);
  const serialized = `${JSON.stringify(sanitized, null, 2)}\n`;
  const bytes = Buffer.byteLength(serialized, 'utf8');
  const otherBytes = computeExistingFixtureBytes(filename);
  const totalBytes = otherBytes + bytes;

  if (totalBytes > MAX_FIXTURES_TOTAL_BYTES) {
    throw new Error(
      `Fixture size guard exceeded for ${filename}: ${String(totalBytes)} bytes > ${String(MAX_FIXTURES_TOTAL_BYTES)} byte limit`,
    );
  }

  mkdirSync(FIXTURES_DIR, { recursive: true });
  const filePath = path.join(FIXTURES_DIR, filename);
  writeFileSync(filePath, serialized, 'utf8');

  return { filePath, bytes, totalBytes };
}

export interface HttpProbeResponse {
  ok: boolean;
  status: number;
  statusText: string;
  latencyMs: number;
  body: unknown;
  errorMessage?: string;
}

export interface HttpProbeInit {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
}

export async function fetchJsonProbe(
  url: string,
  init: HttpProbeInit = {},
  timeoutMs: number = 15_000,
): Promise<HttpProbeResponse> {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, timeoutMs);
  const startedAt = performance.now();

  try {
    const response = await fetch(url, {
      ...init,
      signal: controller.signal,
    });
    const latencyMs = Math.round(performance.now() - startedAt);
    const rawText = await response.text();
    let parsed: unknown = rawText;

    if (rawText.trim().length > 0) {
      try {
        parsed = JSON.parse(rawText) as unknown;
      } catch {
        parsed = rawText.slice(0, 1000);
      }
    } else {
      parsed = null;
    }

    return {
      ok: response.ok,
      status: response.status,
      statusText: response.statusText,
      latencyMs,
      body: parsed,
    };
  } catch (err) {
    const latencyMs = Math.round(performance.now() - startedAt);
    const message = err instanceof Error ? err.message : 'Unknown network error';
    return {
      ok: false,
      status: 0,
      statusText: 'NETWORK_ERROR',
      latencyMs,
      body: null,
      errorMessage: message,
    };
  } finally {
    clearTimeout(timer);
  }
}

export function isMainModule(metaUrl: string): boolean {
  const entry = process.argv[1];
  if (!entry) {
    return false;
  }
  return path.resolve(entry) === path.resolve(fileURLToPath(metaUrl));
}
