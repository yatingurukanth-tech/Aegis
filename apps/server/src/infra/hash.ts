import { createHash } from 'node:crypto';

export interface NormalizeHashOptions {
  readonly omitKeys?: ReadonlySet<string> | undefined;
}

/**
 * Recursively normalizes values (1 dp rounded finite numbers, sorted object keys)
 * for deterministic SHA-256 content hashing.
 */
export function normalizeForHash(value: unknown, options?: NormalizeHashOptions): unknown {
  if (value === null || value === undefined) {
    return value;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    const rounded = Math.round(value * 10) / 10;
    return Object.is(rounded, -0) ? 0 : rounded;
  }
  if (Array.isArray(value)) {
    return value.map((item) => normalizeForHash(item, options));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    const omitKeys = options?.omitKeys;
    const entries = Object.entries(value).sort(([a], [b]) => a.localeCompare(b));
    for (const [key, v] of entries) {
      if (omitKeys?.has(key)) continue;
      if (v !== undefined) {
        out[key] = normalizeForHash(v, options);
      }
    }
    return out;
  }
  return value;
}

/** Computes a SHA-256 hex digest of a canonical JSON value. */
export function sha256CanonicalHex(value: unknown, options?: NormalizeHashOptions): string {
  return createHash('sha256')
    .update(JSON.stringify(normalizeForHash(value, options)))
    .digest('hex');
}
