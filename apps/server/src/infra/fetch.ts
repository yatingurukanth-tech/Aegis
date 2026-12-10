import { z } from 'zod';
import { CircuitBreaker } from './circuit-breaker.js';
import { ProviderError, isProviderError, type ProviderName } from './errors.js';

export interface FetchJsonOptions<T> {
  provider: ProviderName;
  method?: string;
  headers?: NonNullable<RequestInit['headers']>;
  body?: NonNullable<RequestInit['body']>;
  json?: unknown;
  timeoutMs?: number;
  retries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  retryOnTimeout?: boolean;
  signal?: AbortSignal;
  schema?: z.ZodType<T>;
  breaker?: CircuitBreaker;
  countFailure?: (err: ProviderError) => boolean;
  random?: () => number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  fetchFn?: typeof fetch;
  now?: () => number;
}

export interface FetchJsonResult<T> {
  data: T;
  status: number;
  latencyMs: number;
  attempts: number;
}

const DEFAULT_TIMEOUT_MS = 5_000;
const DEFAULT_RETRIES = 1;
const DEFAULT_BASE_DELAY_MS = 200;
const DEFAULT_MAX_DELAY_MS = 2_000;

export function defaultCountBreakerFailure(err: ProviderError): boolean {
  return (
    err.code === 'network' ||
    err.code === 'timeout' ||
    err.code === 'upstream_5xx' ||
    err.code === 'rate_limit'
  );
}

export function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(
      signal.reason instanceof Error ? signal.reason : new Error('Sleep aborted'),
    );
  }
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve, reject) => {
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(signal?.reason instanceof Error ? signal.reason : new Error('Sleep aborted'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function isAbortLikeError(err: unknown, controllerAborted: boolean): boolean {
  if (controllerAborted) return true;
  if (typeof err === 'object' && err !== null && 'name' in err) {
    return err.name === 'AbortError' || err.name === 'TimeoutError';
  }
  return false;
}

function mapHttpStatusError(provider: ProviderName, status: number): ProviderError {
  if (status === 401 || status === 403) {
    return new ProviderError(
      'auth',
      provider,
      `${provider} authentication failed (${String(status)})`,
      {
        status,
        retryable: false,
      },
    );
  }
  if (status === 429) {
    return new ProviderError('rate_limit', provider, `${provider} rate limited (429)`, {
      status,
      retryable: true,
    });
  }
  if (status >= 500) {
    return new ProviderError(
      'upstream_5xx',
      provider,
      `${provider} server error (${String(status)})`,
      {
        status,
        retryable: true,
      },
    );
  }
  return new ProviderError(
    'bad_request',
    provider,
    `${provider} request failed (${String(status)})`,
    {
      status,
      retryable: false,
    },
  );
}

function buildRequestInit<T>(options: FetchJsonOptions<T>, signal: AbortSignal): RequestInit {
  const headers = new Headers(options.headers);
  let body: NonNullable<RequestInit['body']> | undefined = options.body;

  if (body === undefined && options.json !== undefined) {
    body = JSON.stringify(options.json);
    if (!headers.has('content-type')) {
      headers.set('content-type', 'application/json');
    }
  }

  const init: RequestInit = {
    method: options.method ?? 'GET',
    headers,
    signal,
  };

  if (body !== undefined) {
    init.body = body;
  }

  return init;
}

export async function fetchJson<T>(
  url: string,
  options: FetchJsonOptions<T>,
): Promise<FetchJsonResult<T>> {
  const {
    provider,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    retries = DEFAULT_RETRIES,
    baseDelayMs = DEFAULT_BASE_DELAY_MS,
    maxDelayMs = DEFAULT_MAX_DELAY_MS,
    retryOnTimeout = false,
    signal: externalSignal,
    schema,
    breaker,
    countFailure = defaultCountBreakerFailure,
    random = Math.random,
    sleep = defaultSleep,
    fetchFn = globalThis.fetch,
    now = () => Date.now(),
  } = options;

  const maxRetries = Math.max(0, Math.floor(retries));
  const startMs = now();

  if (breaker !== undefined && !breaker.tryStart()) {
    throw new ProviderError(
      'circuit_open',
      breaker.name,
      `Circuit breaker is open for ${breaker.name}`,
    );
  }

  const runAttempt = async (): Promise<{ data: T; status: number }> => {
    if (externalSignal?.aborted) {
      throw new ProviderError('timeout', provider, `Request aborted for ${provider}`, {
        retryable: false,
        cause: externalSignal.reason,
      });
    }

    const controller = new AbortController();
    const abortState = {
      timedOut: false,
      externalAborted: false,
    };

    const onExternalAbort = (): void => {
      abortState.externalAborted = true;
      controller.abort(externalSignal?.reason);
    };
    externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    if (timeoutMs > 0 && Number.isFinite(timeoutMs)) {
      timeoutId = setTimeout(() => {
        abortState.timedOut = true;
        controller.abort(new Error(`Request timed out after ${String(timeoutMs)}ms`));
      }, timeoutMs);
    }

    let onAbortReject: (() => void) | undefined;
    const abortPromise = new Promise<never>((_resolve, reject) => {
      const rejectAbort = (): void => {
        const abortedByExternal = abortState.externalAborted || Boolean(externalSignal?.aborted);
        reject(
          new ProviderError(
            'timeout',
            provider,
            abortedByExternal
              ? `Request aborted for ${provider}`
              : `${provider} timed out after ${String(timeoutMs)}ms`,
            {
              retryable: !abortedByExternal && retryOnTimeout,
              cause: controller.signal.reason,
            },
          ),
        );
      };

      onAbortReject = rejectAbort;
      if (controller.signal.aborted) {
        rejectAbort();
        return;
      }
      controller.signal.addEventListener('abort', rejectAbort, { once: true });
    });

    const workPromise = (async (): Promise<{ data: T; status: number }> => {
      const init = buildRequestInit(options, controller.signal);

      let response: Response;
      try {
        response = await fetchFn(url, init);
      } catch (err) {
        if (isProviderError(err)) {
          throw err;
        }
        if (abortState.timedOut || isAbortLikeError(err, controller.signal.aborted)) {
          const abortedByExternal = abortState.externalAborted || Boolean(externalSignal?.aborted);
          throw new ProviderError(
            'timeout',
            provider,
            abortedByExternal
              ? `Request aborted for ${provider}`
              : `${provider} timed out after ${String(timeoutMs)}ms`,
            {
              retryable: !abortedByExternal && retryOnTimeout,
              cause: err,
            },
          );
        }
        const message = err instanceof Error ? err.message : 'Network error';
        throw new ProviderError('network', provider, `${provider} network error: ${message}`, {
          retryable: true,
          cause: err,
        });
      }

      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw mapHttpStatusError(provider, response.status);
      }

      let rawText: string;
      try {
        rawText = await response.text();
      } catch (err) {
        if (abortState.timedOut || isAbortLikeError(err, controller.signal.aborted)) {
          const abortedByExternal = abortState.externalAborted || Boolean(externalSignal?.aborted);
          throw new ProviderError(
            'timeout',
            provider,
            abortedByExternal
              ? `Request aborted for ${provider}`
              : `${provider} timed out reading response after ${String(timeoutMs)}ms`,
            {
              retryable: !abortedByExternal && retryOnTimeout,
              cause: err,
            },
          );
        }
        const message = err instanceof Error ? err.message : 'Failed reading response';
        throw new ProviderError('network', provider, `${provider} network error: ${message}`, {
          retryable: true,
          cause: err,
        });
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(rawText) as unknown;
      } catch (err) {
        throw new ProviderError('schema', provider, `${provider} returned invalid JSON`, {
          status: response.status,
          retryable: false,
          cause: err,
        });
      }

      if (schema !== undefined) {
        const validation = schema.safeParse(parsed);
        if (!validation.success) {
          throw new ProviderError(
            'schema',
            provider,
            `${provider} response schema mismatch: ${validation.error.message}`,
            {
              status: response.status,
              retryable: false,
              cause: validation.error,
            },
          );
        }
        return { data: validation.data, status: response.status };
      }

      return { data: parsed as T, status: response.status };
    })();

    // Prevent unhandled rejections if the other branch wins Promise.race first.
    workPromise.catch(() => undefined);
    abortPromise.catch(() => undefined);

    try {
      return await Promise.race([workPromise, abortPromise]);
    } finally {
      if (timeoutId !== undefined) {
        clearTimeout(timeoutId);
      }
      externalSignal?.removeEventListener('abort', onExternalAbort);
      if (onAbortReject !== undefined) {
        controller.signal.removeEventListener('abort', onAbortReject);
      }
    }
  };

  let lastError: ProviderError | undefined;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      const outcome = await runAttempt();
      breaker?.recordSuccess();
      return {
        data: outcome.data,
        status: outcome.status,
        latencyMs: Math.max(0, now() - startMs),
        attempts: attempt + 1,
      };
    } catch (err) {
      const providerErr = isProviderError(err)
        ? err
        : new ProviderError('network', provider, `${provider} unexpected failure`, {
            retryable: false,
            cause: err,
          });
      lastError = providerErr;

      const canRetry = attempt < maxRetries && providerErr.retryable && !externalSignal?.aborted;

      if (!canRetry) {
        break;
      }

      const backoffCap = Math.min(maxDelayMs, baseDelayMs * 2 ** attempt);
      const rawDelay = random() * backoffCap;
      const delayMs = Number.isFinite(rawDelay) ? Math.max(0, rawDelay) : 0;

      try {
        await sleep(delayMs, externalSignal);
      } catch (sleepErr) {
        lastError = new ProviderError('timeout', provider, `Request aborted for ${provider}`, {
          retryable: false,
          cause: sleepErr,
        });
        break;
      }
    }
  }

  const finalError =
    lastError ?? new ProviderError('network', provider, `${provider} failed unexpectedly`);

  if (breaker !== undefined) {
    if (!externalSignal?.aborted && countFailure(finalError)) {
      breaker.recordFailure();
    } else {
      breaker.releaseProbe();
    }
  }

  throw finalError;
}
