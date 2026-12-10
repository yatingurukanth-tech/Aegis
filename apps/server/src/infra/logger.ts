import { APP_NAME } from '@aegis/core';
import { isProviderError } from './errors.js';

export type LogSeverity = 'DEBUG' | 'INFO' | 'WARNING' | 'ERROR';

export type LogMeta = Record<string, unknown>;

export interface Logger {
  debug(message: string, meta?: LogMeta): void;
  info(message: string, meta?: LogMeta): void;
  warn(message: string, meta?: LogMeta): void;
  error(message: string, meta?: LogMeta): void;
  child(bindings: LogMeta): Logger;
}

export interface CreateLoggerOptions {
  level?: LogSeverity;
  service?: string;
  requestId?: string;
  bindings?: LogMeta;
  now?: () => Date;
  stdout?: (chunk: string) => void;
  stderr?: (chunk: string) => void;
}

const SEVERITY_RANK: Record<LogSeverity, number> = {
  DEBUG: 0,
  INFO: 1,
  WARNING: 2,
  ERROR: 3,
};

const REDACTED = '[REDACTED]';
const SENSITIVE_KEY_PATTERN = /token|secret|key|auth|password|credential/i;
const GOOGLE_KEY_PATTERN = /AIza[0-9A-Za-z_-]{8,}/g;
const BEARER_PATTERN = /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi;
const SENSITIVE_QUERY_PATTERN =
  /([?&](?:key|token|api_key|apikey|access_token|secret|password)=)[^&\s#]+/gi;

export function parseLogSeverity(raw: string | undefined): LogSeverity | undefined {
  if (!raw) return undefined;
  const upper = raw.trim().toUpperCase();
  if (upper === 'WARN') return 'WARNING';
  if (upper === 'DEBUG' || upper === 'INFO' || upper === 'WARNING' || upper === 'ERROR') {
    return upper;
  }
  return undefined;
}

export function redactString(input: string): string {
  return input
    .replace(GOOGLE_KEY_PATTERN, REDACTED)
    .replace(BEARER_PATTERN, `Bearer ${REDACTED}`)
    .replace(SENSITIVE_QUERY_PATTERN, `$1${REDACTED}`);
}

function sanitizeError(err: Error, seen: WeakSet<object>): Record<string, unknown> {
  const result: Record<string, unknown> = {
    name: err.name,
    message: redactString(err.message),
  };

  if (err.stack !== undefined) {
    result.stack = redactString(err.stack);
  }

  if (isProviderError(err)) {
    result.code = err.code;
    result.provider = err.provider;
    result.retryable = err.retryable;
    if (err.status !== undefined) {
      result.status = err.status;
    }
  }

  if (err.cause !== undefined) {
    result.cause = sanitizeValue(err.cause, seen);
  }

  return result;
}

function sanitizeObject(
  record: Record<string, unknown>,
  seen: WeakSet<object>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(record)) {
    if (value === undefined) continue;
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      out[key] = REDACTED;
      continue;
    }
    out[key] = sanitizeValue(value, seen);
  }

  return out;
}

function sanitizeValue(value: unknown, seen: WeakSet<object>): unknown {
  if (value === null || value === undefined) {
    return value;
  }

  if (typeof value === 'string') {
    return redactString(value);
  }

  if (typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }

  if (typeof value === 'bigint') {
    return value.toString();
  }

  if (typeof value === 'symbol' || typeof value === 'function') {
    return `[${typeof value}]`;
  }

  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? 'Invalid Date' : value.toISOString();
  }

  if (typeof value === 'object') {
    if (seen.has(value)) {
      return '[Circular]';
    }
    seen.add(value);
    try {
      if (value instanceof Error) {
        return sanitizeError(value, seen);
      }
      if (Array.isArray(value)) {
        return value.map((item) => sanitizeValue(item, seen));
      }
      return sanitizeObject(value as Record<string, unknown>, seen);
    } finally {
      seen.delete(value);
    }
  }

  return '[Unsupported]';
}

export function sanitizeLogMeta(meta: LogMeta): Record<string, unknown> {
  return sanitizeObject(meta, new WeakSet<object>());
}

export function createLogger(options: CreateLoggerOptions = {}): Logger {
  const minLevel: LogSeverity = options.level ?? parseLogSeverity(process.env.LOG_LEVEL) ?? 'INFO';
  const service = options.service ?? APP_NAME;
  const now = options.now ?? (() => new Date());
  const writeStdout =
    options.stdout ??
    ((chunk: string) => {
      process.stdout.write(chunk);
    });
  const writeStderr =
    options.stderr ??
    ((chunk: string) => {
      process.stderr.write(chunk);
    });

  const baseBindings: LogMeta = {
    ...(options.bindings ?? {}),
    ...(options.requestId !== undefined ? { requestId: options.requestId } : {}),
  };

  function makeLogger(bindings: LogMeta): Logger {
    function log(severity: LogSeverity, message: string, meta?: LogMeta): void {
      if (SEVERITY_RANK[severity] < SEVERITY_RANK[minLevel]) {
        return;
      }

      const sanitizedBindings = sanitizeLogMeta(bindings);
      const sanitizedMeta = meta !== undefined ? sanitizeLogMeta(meta) : undefined;

      const entry: Record<string, unknown> = {
        ...sanitizedBindings,
        ...(sanitizedMeta ?? {}),
        severity,
        message: redactString(message),
        timestamp: now().toISOString(),
        service,
      };

      const line = `${JSON.stringify(entry)}\n`;
      if (severity === 'WARNING' || severity === 'ERROR') {
        writeStderr(line);
      } else {
        writeStdout(line);
      }
    }

    return {
      debug(message: string, meta?: LogMeta): void {
        log('DEBUG', message, meta);
      },
      info(message: string, meta?: LogMeta): void {
        log('INFO', message, meta);
      },
      warn(message: string, meta?: LogMeta): void {
        log('WARNING', message, meta);
      },
      error(message: string, meta?: LogMeta): void {
        log('ERROR', message, meta);
      },
      child(childBindings: LogMeta): Logger {
        return makeLogger({ ...bindings, ...childBindings });
      },
    };
  }

  return makeLogger(baseBindings);
}

export const logger: Logger = createLogger();
