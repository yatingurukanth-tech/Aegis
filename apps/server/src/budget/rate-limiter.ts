import { isIP } from 'node:net';

const ONE_MINUTE_MS = 60_000;
const DEFAULT_CAPACITY = 30;
const DEFAULT_REFILL_PER_MINUTE = 30;
const DEFAULT_MAX_BUCKETS = 10_000;
const DEFAULT_STALE_TTL_MS = 3_600_000;

function readHeaderValue(
  headers: Headers | Record<string, string | string[] | undefined>,
  name: string,
): string | string[] | undefined {
  if (headers instanceof Headers) {
    return headers.get(name) ?? undefined;
  }
  const target = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === target) {
      return value;
    }
  }
  return undefined;
}

/**
 * Extracts the client IP from request headers for per-IP rate limiting.
 *
 * Cloud Run proxy assumption: Google Front End / Cloud Run Envoy appends the
 * true connecting client IP at the rightmost position of `X-Forwarded-For`,
 * whereas leftmost entries can be freely spoofed by callers. Therefore we scan
 * comma-separated entries from right to left and return the rightmost valid IP.
 */
export function extractClientIp(
  headers: Headers | Record<string, string | string[] | undefined>,
  fallbackIp = 'unknown',
): string {
  const rawXff = readHeaderValue(headers, 'x-forwarded-for');
  if (rawXff !== undefined) {
    const combined = Array.isArray(rawXff) ? rawXff.join(',') : rawXff;
    const parts = combined.split(',');
    for (let i = parts.length - 1; i >= 0; i -= 1) {
      const candidate = parts[i]?.trim();
      if (candidate !== undefined && candidate.length > 0 && isIP(candidate) !== 0) {
        return candidate;
      }
    }
  }

  const normalizedFallback = fallbackIp.trim();
  return normalizedFallback.length > 0 ? normalizedFallback : 'unknown';
}

export interface TokenBucketRateLimiterOptions {
  capacity?: number;
  refillPerMinute?: number;
  now?: () => number;
  maxBuckets?: number;
  staleTtlMs?: number;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterS: number;
  resetAtMs: number;
}

interface BucketState {
  tokens: number;
  lastRefillMs: number;
}

/**
 * Per-IP token bucket rate limiter with lazy stale-bucket eviction and bounded memory.
 */
export class TokenBucketRateLimiter {
  private readonly capacity: number;
  private readonly refillRatePerMs: number;
  private readonly now: () => number;
  private readonly maxBuckets: number;
  private readonly staleTtlMs: number;
  private readonly buckets = new Map<string, BucketState>();

  constructor(options: TokenBucketRateLimiterOptions = {}) {
    this.capacity = Math.max(0, options.capacity ?? DEFAULT_CAPACITY);
    const refillPerMinute = Math.max(0, options.refillPerMinute ?? DEFAULT_REFILL_PER_MINUTE);
    this.refillRatePerMs = refillPerMinute / ONE_MINUTE_MS;
    this.now = options.now ?? (() => Date.now());
    this.maxBuckets = Math.max(1, Math.floor(options.maxBuckets ?? DEFAULT_MAX_BUCKETS));
    this.staleTtlMs = Math.max(0, options.staleTtlMs ?? DEFAULT_STALE_TTL_MS);
  }

  get size(): number {
    return this.buckets.size;
  }

  consume(ip: string, cost = 1): RateLimitResult {
    const nowMs = this.now();
    const normalizedCost = Number.isFinite(cost) && cost >= 0 ? cost : 1;

    let bucket = this.buckets.get(ip);
    if (bucket !== undefined) {
      const elapsedMs = Math.max(0, nowMs - bucket.lastRefillMs);
      bucket.tokens = Math.min(this.capacity, bucket.tokens + elapsedMs * this.refillRatePerMs);
      bucket.lastRefillMs = nowMs;
      // Refresh LRU insertion order.
      this.buckets.delete(ip);
      this.buckets.set(ip, bucket);
    } else {
      if (this.buckets.size >= this.maxBuckets) {
        this.evictStaleOrOldest(nowMs);
      }
      bucket = {
        tokens: this.capacity,
        lastRefillMs: nowMs,
      };
      this.buckets.set(ip, bucket);
    }

    if (normalizedCost > this.capacity) {
      return {
        allowed: false,
        remaining: Math.floor(bucket.tokens),
        retryAfterS: this.computeRetryAfterSeconds(normalizedCost - bucket.tokens),
        resetAtMs: this.computeResetAtMs(nowMs, bucket.tokens),
      };
    }

    if (bucket.tokens >= normalizedCost) {
      bucket.tokens -= normalizedCost;
      return {
        allowed: true,
        remaining: Math.floor(bucket.tokens),
        retryAfterS: 0,
        resetAtMs: this.computeResetAtMs(nowMs, bucket.tokens),
      };
    }

    const deficit = normalizedCost - bucket.tokens;
    return {
      allowed: false,
      remaining: Math.floor(Math.max(0, bucket.tokens)),
      retryAfterS: this.computeRetryAfterSeconds(deficit),
      resetAtMs: this.computeResetAtMs(nowMs, bucket.tokens),
    };
  }

  clear(): void {
    this.buckets.clear();
  }

  private computeRetryAfterSeconds(deficitTokens: number): number {
    if (deficitTokens <= 0) {
      return 0;
    }
    if (this.refillRatePerMs <= 0) {
      return 60;
    }
    return Math.max(1, Math.ceil(deficitTokens / this.refillRatePerMs / 1000));
  }

  private computeResetAtMs(nowMs: number, currentTokens: number): number {
    const missingTokens = Math.max(0, this.capacity - currentTokens);
    if (missingTokens === 0 || this.refillRatePerMs <= 0) {
      return nowMs;
    }
    return nowMs + Math.ceil(missingTokens / this.refillRatePerMs);
  }

  private evictStaleOrOldest(nowMs: number): void {
    for (const [key, entry] of this.buckets) {
      if (nowMs - entry.lastRefillMs >= this.staleTtlMs) {
        this.buckets.delete(key);
      }
    }

    while (this.buckets.size >= this.maxBuckets) {
      const oldestKey = this.buckets.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      this.buckets.delete(oldestKey);
    }
  }
}
