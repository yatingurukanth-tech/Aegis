export interface SseMessage {
  id?: string;
  event: string;
  data: string;
}

export interface SseClientOptions {
  url: string;
  onMessage: (msg: SseMessage) => void;
  onStateChange?: (state: 'connecting' | 'connected' | 'reconnecting' | 'error') => void;
  onSessionNotFound?: () => void;
  fetchImpl?: typeof fetch;
  initialLastEventId?: string | null;
  maxReconnectDelayMs?: number;
}

/**
 * Fetch-based SSE client supporting Last-Event-ID replay, automatic reconnect
 * with exponential backoff, and HTTP 404 detection for Cloud Run session recovery.
 */
export class SseClient {
  private readonly opts: SseClientOptions;
  private controller: AbortController | null = null;
  private closed = false;
  private lastEventId: string | null;
  private attempt = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(opts: SseClientOptions) {
    this.opts = opts;
    this.lastEventId = opts.initialLastEventId ?? null;
  }

  public getLastEventId(): string | null {
    return this.lastEventId;
  }

  public start(): void {
    if (this.controller || this.retryTimer !== null) return;
    this.closed = false;
    void this.connect();
  }

  public close(): void {
    this.closed = true;
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    if (this.controller) {
      this.controller.abort();
      this.controller = null;
    }
  }

  private async connect(): Promise<void> {
    if (this.closed) return;
    this.opts.onStateChange?.(this.attempt === 0 ? 'connecting' : 'reconnecting');

    const ctrl = new AbortController();
    const isAborted = () => ctrl.signal.aborted;
    this.controller = ctrl;
    const fetchFn = this.opts.fetchImpl ?? fetch;

    const headers: Record<string, string> = {
      Accept: 'text/event-stream',
    };
    if (this.lastEventId !== null) {
      headers['Last-Event-ID'] = this.lastEventId;
    }

    try {
      const response = await fetchFn(this.opts.url, {
        method: 'GET',
        headers,
        signal: ctrl.signal,
      });

      if (isAborted()) return;

      if (response.status === 404) {
        this.closed = true;
        this.opts.onStateChange?.('error');
        this.opts.onSessionNotFound?.();
        return;
      }

      if (!response.ok || !response.body) {
        this.scheduleReconnect();
        return;
      }

      this.opts.onStateChange?.('connected');

      const receivedMessage = await this.readStream(response.body, ctrl.signal);
      if (receivedMessage) {
        this.attempt = 0;
      }
      if (!isAborted()) this.scheduleReconnect();
    } catch (err) {
      if (isAborted() || this.closed) return;
      if (err instanceof DOMException && err.name === 'AbortError') return;
      this.scheduleReconnect();
    } finally {
      if (this.controller === ctrl) this.controller = null;
    }
  }

  private async readStream(
    body: ReadableStream<Uint8Array>,
    signal: AbortSignal,
  ): Promise<boolean> {
    const isAborted = () => signal.aborted;
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let currentEvent = 'message';
    let currentId: string | undefined;
    let dataLines: string[] = [];
    let dispatchedAny = false;

    const dispatch = () => {
      if (dataLines.length === 0) {
        currentEvent = 'message';
        currentId = undefined;
        return;
      }
      if (currentId !== undefined) {
        this.lastEventId = currentId;
      }
      dispatchedAny = true;
      this.attempt = 0;
      this.opts.onMessage({
        ...(currentId !== undefined ? { id: currentId } : {}),
        event: currentEvent,
        data: dataLines.join('\n'),
      });
      currentEvent = 'message';
      currentId = undefined;
      dataLines = [];
    };

    try {
      while (!isAborted()) {
        const { done, value } = await reader.read();
        if (done || isAborted()) break;
        buffer += decoder.decode(value, { stream: true });

        let newlineIdx = buffer.indexOf('\n');
        while (newlineIdx !== -1 && !isAborted()) {
          const rawLine = buffer.slice(0, newlineIdx);
          buffer = buffer.slice(newlineIdx + 1);
          const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;

          if (line === '') {
            dispatch();
          } else if (line.startsWith(':')) {
            // Heartbeat comment; ignore
          } else if (line.startsWith('event:')) {
            currentEvent = line.slice(6).trim();
          } else if (line.startsWith('id:')) {
            currentId = line.slice(3).trim();
          } else if (line.startsWith('data:')) {
            dataLines.push(line.slice(5).trimStart());
          }
          newlineIdx = buffer.indexOf('\n');
        }
      }
      if (!isAborted() && dataLines.length > 0) {
        dispatch();
      }
    } finally {
      reader.releaseLock();
    }
    return dispatchedAny;
  }

  private scheduleReconnect(): void {
    if (this.closed) return;
    this.attempt += 1;
    this.opts.onStateChange?.('reconnecting');
    const maxDelay = this.opts.maxReconnectDelayMs ?? 10_000;
    const delay = Math.min(maxDelay, 400 * 2 ** Math.min(this.attempt - 1, 5));
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.connect();
    }, delay);
  }
}
