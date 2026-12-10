import { ProviderError, type ProviderName } from './errors.js';

export type CircuitState = 'closed' | 'open' | 'half_open';

export interface CircuitBreakerOptions {
  name: ProviderName;
  failureThreshold?: number;
  cooldownMs?: number;
  now?: () => number;
}

export class CircuitBreaker {
  readonly name: ProviderName;
  readonly failureThreshold: number;
  readonly cooldownMs: number;

  private readonly now: () => number;
  private state: CircuitState = 'closed';
  private consecutiveFailures = 0;
  private openedAtMs: number | null = null;
  private halfOpenProbeInFlight = false;

  constructor(name: ProviderName, options?: Omit<CircuitBreakerOptions, 'name'>);
  constructor(options: CircuitBreakerOptions);
  constructor(
    nameOrOptions: ProviderName | CircuitBreakerOptions,
    maybeOptions?: Omit<CircuitBreakerOptions, 'name'>,
  ) {
    const resolved: CircuitBreakerOptions =
      typeof nameOrOptions === 'string'
        ? { name: nameOrOptions, ...(maybeOptions ?? {}) }
        : nameOrOptions;

    this.name = resolved.name;
    this.failureThreshold = Math.max(1, Math.floor(resolved.failureThreshold ?? 3));
    this.cooldownMs = Math.max(0, resolved.cooldownMs ?? 60_000);
    this.now = resolved.now ?? (() => Date.now());
  }

  private syncState(): CircuitState {
    if (
      this.state === 'open' &&
      this.openedAtMs !== null &&
      this.now() - this.openedAtMs >= this.cooldownMs
    ) {
      this.state = 'half_open';
      this.halfOpenProbeInFlight = false;
    }
    return this.state;
  }

  getState(): CircuitState {
    return this.syncState();
  }

  getConsecutiveFailures(): number {
    return this.consecutiveFailures;
  }

  canExecute(): boolean {
    const current = this.syncState();
    if (current === 'closed') return true;
    if (current === 'open') return false;
    return !this.halfOpenProbeInFlight;
  }

  tryStart(): boolean {
    if (!this.canExecute()) {
      return false;
    }
    if (this.state === 'half_open') {
      this.halfOpenProbeInFlight = true;
    }
    return true;
  }

  releaseProbe(): void {
    if (this.state === 'half_open') {
      this.halfOpenProbeInFlight = false;
    }
  }

  recordSuccess(): void {
    this.state = 'closed';
    this.consecutiveFailures = 0;
    this.openedAtMs = null;
    this.halfOpenProbeInFlight = false;
  }

  recordFailure(): void {
    const current = this.syncState();
    if (current === 'half_open') {
      this.state = 'open';
      this.openedAtMs = this.now();
      this.halfOpenProbeInFlight = false;
      this.consecutiveFailures = this.failureThreshold;
      return;
    }

    if (current === 'closed') {
      this.consecutiveFailures += 1;
      if (this.consecutiveFailures >= this.failureThreshold) {
        this.state = 'open';
        this.openedAtMs = this.now();
        this.halfOpenProbeInFlight = false;
      }
      return;
    }

    this.openedAtMs = this.now();
  }

  async execute<T>(fn: () => Promise<T>): Promise<T> {
    if (!this.tryStart()) {
      throw new ProviderError(
        'circuit_open',
        this.name,
        `Circuit breaker is open for ${this.name}`,
      );
    }

    try {
      const result = await fn();
      this.recordSuccess();
      return result;
    } catch (err) {
      this.recordFailure();
      throw err;
    }
  }

  reset(): void {
    this.state = 'closed';
    this.consecutiveFailures = 0;
    this.openedAtMs = null;
    this.halfOpenProbeInFlight = false;
  }
}
