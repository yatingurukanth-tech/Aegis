export type ProviderName =
  | 'clef-flash'
  | 'clef'
  | 'gemini-decision-1'
  | 'gemini-4-hydrogen'
  | 'open-meteo'
  | 'google-routes'
  | 'osrm'
  | 'firestore'
  | (string & {});

export type ProviderErrorCode =
  | 'timeout'
  | 'network'
  | 'auth'
  | 'rate_limit'
  | 'upstream_5xx'
  | 'bad_request'
  | 'schema'
  | 'circuit_open'
  | 'budget_exhausted'
  | 'disabled';

export interface ProviderErrorOptions {
  status?: number;
  retryable?: boolean;
  cause?: unknown;
}

export function isRetryableCode(code: ProviderErrorCode, retryOnTimeout = false): boolean {
  switch (code) {
    case 'network':
    case 'rate_limit':
    case 'upstream_5xx':
      return true;
    case 'timeout':
      return retryOnTimeout;
    case 'auth':
    case 'bad_request':
    case 'schema':
    case 'circuit_open':
    case 'budget_exhausted':
    case 'disabled':
      return false;
  }
}

export class ProviderError extends Error {
  readonly code: ProviderErrorCode;
  readonly provider: ProviderName;
  readonly status?: number;
  readonly retryable: boolean;

  constructor(
    code: ProviderErrorCode,
    provider: ProviderName,
    message?: string,
    options?: ProviderErrorOptions,
  ) {
    const statusSuffix = options?.status !== undefined ? ` (status ${String(options.status)})` : '';
    const resolvedMessage = message ?? `${provider} failed with ${code}${statusSuffix}`;

    super(resolvedMessage, options?.cause !== undefined ? { cause: options.cause } : undefined);

    this.name = 'ProviderError';
    this.code = code;
    this.provider = provider;
    if (options?.status !== undefined) {
      this.status = options.status;
    }
    this.retryable = options?.retryable ?? isRetryableCode(code);
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export function isProviderError(err: unknown): err is ProviderError {
  return err instanceof ProviderError;
}

export type ApiErrorCode =
  | 'BAD_REQUEST'
  | 'NOT_FOUND'
  | 'RATE_LIMITED'
  | 'PAYLOAD_TOO_LARGE'
  | 'CONFLICT'
  | 'INTERNAL_ERROR';

export interface ErrorEnvelope {
  error: {
    code: ApiErrorCode;
    message: string;
    requestId: string;
  };
}

export function errorEnvelope(
  code: ApiErrorCode,
  message: string,
  requestId: string,
): ErrorEnvelope {
  return {
    error: {
      code,
      message,
      requestId,
    },
  };
}
