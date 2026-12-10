import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMockSnapshot } from '../src/lib/mockSse.js';
import { useSwarmStore } from '../src/store/useSwarmStore.js';
import type { AgentEvent, AppMode, WorldSnapshot } from '../src/types/contracts.js';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function snapshot(mode: AppMode, sessionId: string, simTime = 0): WorldSnapshot {
  return { ...createMockSnapshot(mode), sessionId, simTime };
}

function requestUrl(input: string | URL | Request): string {
  if (typeof input === 'string') return input;
  return input instanceof URL ? input.href : input.url;
}

function sessionResponse(world: WorldSnapshot): Response {
  return Response.json({ sessionId: world.sessionId, snapshot: world });
}

function streamResponse(signal: AbortSignal | null | undefined): {
  response: Response;
  send: (frame: string) => void;
} {
  const encoder = new TextEncoder();
  let send = (_frame: string): void => {};
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      send = (frame) => {
        controller.enqueue(encoder.encode(frame));
      };
      signal?.addEventListener(
        'abort',
        () => {
          controller.close();
        },
        { once: true },
      );
    },
  });
  return {
    response: new Response(body),
    send: (frame) => {
      send(frame);
    },
  };
}

function frame(event: string, seq: number, data: unknown): string {
  return `id: ${String(seq)}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

function deliveryEvent(id: string): AgentEvent {
  return {
    id,
    seq: 1,
    simTime: 100,
    agent: 'commander',
    type: 'delivery.completed',
    summary: 'Relief delivery completed',
    payload: { orderId: 'relief-order' },
  };
}

describe('mission control session lifecycle', () => {
  beforeEach(() => {
    useSwarmStore.setState(useSwarmStore.getInitialState(), true);
  });

  afterEach(() => {
    useSwarmStore.getState().cleanup();
    vi.unstubAllGlobals();
  });

  it('discards a previous mode response after a newer session connects', async () => {
    const oldRequest = deferred<Response>();
    const oldSessionRequested = deferred<AbortSignal | null | undefined>();
    const streams: string[] = [];
    const mockFetch: typeof fetch = async (path, options) => {
      const url = requestUrl(path);
      if (url === '/api/sessions') {
        if (typeof options?.body === 'string' && options.body.includes('"demo"')) {
          oldSessionRequested.resolve(options.signal);
          return oldRequest.promise;
        }
        return sessionResponse(snapshot('live', 'new-session'));
      }
      if (url.endsWith('/stream')) {
        streams.push(url);
        return streamResponse(options?.signal).response;
      }
      return new Response(null, { status: 503 });
    };
    vi.stubGlobal('fetch', mockFetch);

    const demo = useSwarmStore.getState().initSession('demo');
    const oldSignal = await oldSessionRequested.promise;
    await useSwarmStore.getState().initSession('live');
    oldRequest.resolve(sessionResponse(snapshot('demo', 'old-session')));
    await demo;

    expect(oldSignal?.aborted).toBe(true);
    expect(useSwarmStore.getState().snapshot?.sessionId).toBe('new-session');
    expect(useSwarmStore.getState().mode).toBe('live');
    expect(streams).toEqual(['/api/sessions/new-session/stream']);
  });

  it('does not recreate a replacement session when an obsolete command returns 404', async () => {
    const command = deferred<Response>();
    const createSession = vi.fn(() => sessionResponse(snapshot('demo', 'replacement')));
    const mockFetch: typeof fetch = async (path, options) => {
      const url = requestUrl(path);
      if (url === '/api/sessions') return createSession();
      if (url.endsWith('/commands')) return command.promise;
      if (url.endsWith('/stream')) return streamResponse(options?.signal).response;
      return new Response(null, { status: 503 });
    };
    vi.stubGlobal('fetch', mockFetch);
    useSwarmStore.getState().applySnapshot(snapshot('demo', 'old-session'));

    const pause = useSwarmStore.getState().sendCommand({ type: 'pause' });
    await useSwarmStore.getState().initSession('demo');
    command.resolve(new Response(null, { status: 404 }));
    await pause;

    expect(createSession).toHaveBeenCalledTimes(1);
    expect(useSwarmStore.getState().sessionId).toBe('replacement');
  });

  it('keeps replayed timeline entries without rewinding the new stream snapshot', async () => {
    const world = snapshot('demo', 'current', 100);
    const requests = vi.fn();
    const mockFetch: typeof fetch = (path, options) => {
      const url = requestUrl(path);
      if (url === '/api/sessions') return Promise.resolve(sessionResponse(world));
      if (url.endsWith('/stream')) {
        const stream = streamResponse(options?.signal);
        stream.send(frame('snapshot', 12, world));
        stream.send(frame('snapshot', 9, { ...world, simTime: 1 }));
        stream.send(frame('tick', 10, { simTime: 10, vehicles: [], zones: [] }));
        stream.send(frame('agent_event', 11, deliveryEvent('replayed')));
        return Promise.resolve(stream.response);
      }
      if (url.endsWith('/snapshot')) requests();
      return Promise.resolve(new Response(null, { status: 503 }));
    };
    vi.stubGlobal('fetch', mockFetch);

    await useSwarmStore.getState().initSession('demo');
    await vi.waitFor(() => {
      expect(useSwarmStore.getState().events).toHaveLength(1);
    });

    expect(useSwarmStore.getState().snapshot?.simTime).toBe(100);
    expect(useSwarmStore.getState().events[0]?.id).toBe('replayed');
    expect(requests).not.toHaveBeenCalled();
  });

  it('keeps the reset snapshot when a refresh from before the reset arrives late', async () => {
    const beforeReset = snapshot('demo', 'current', 100);
    const reset = snapshot('demo', 'current', 0);
    const stream = deferred<ReturnType<typeof streamResponse>>();
    const requested = deferred<null>();
    const stale = deferred<Response>();
    const mockFetch: typeof fetch = async (path, options) => {
      const url = requestUrl(path);
      if (url === '/api/sessions') return sessionResponse(beforeReset);
      if (url.endsWith('/stream')) {
        const connection = streamResponse(options?.signal);
        stream.resolve(connection);
        return connection.response;
      }
      if (url.endsWith('/snapshot')) {
        requested.resolve(null);
        return stale.promise;
      }
      return new Response(null, { status: 503 });
    };
    vi.stubGlobal('fetch', mockFetch);

    await useSwarmStore.getState().initSession('demo');
    const { send } = await stream.promise;
    send(frame('snapshot', 1, beforeReset));
    send(frame('agent_event', 2, deliveryEvent('before-reset')));
    await requested.promise;
    send(frame('snapshot', 3, reset));
    await vi.waitFor(() => {
      expect(useSwarmStore.getState().snapshot?.simTime).toBe(0);
    });

    const staleResponse = Response.json(beforeReset);
    const responseRead = deferred<null>();
    const readJson = staleResponse.json.bind(staleResponse);
    staleResponse.json = async () => {
      const data: unknown = await readJson();
      responseRead.resolve(null);
      return data;
    };
    stale.resolve(staleResponse);
    await responseRead.promise;
    // Drain the refresh continuation after the response body is read.
    await new Promise<void>((resolve) => {
      queueMicrotask(resolve);
    });
    expect(useSwarmStore.getState().snapshot?.simTime).toBe(0);
  });

  it('refreshes deliveries and coalesces changes that arrive during a refresh', async () => {
    const initial = snapshot('demo', 'current');
    const stale = deferred<Response>();
    const updated = snapshot('demo', 'current', 120);
    const stream = deferred<ReturnType<typeof streamResponse>>();
    const refresh = vi
      .fn()
      .mockReturnValueOnce(stale.promise)
      .mockResolvedValueOnce(Response.json(updated));
    const mockFetch: typeof fetch = async (path, options) => {
      const url = requestUrl(path);
      if (url === '/api/sessions') return sessionResponse(initial);
      if (url.endsWith('/stream')) {
        const connection = streamResponse(options?.signal);
        stream.resolve(connection);
        return connection.response;
      }
      if (url.endsWith('/snapshot')) return (await refresh()) as Response;
      return new Response(null, { status: 503 });
    };
    vi.stubGlobal('fetch', mockFetch);

    await useSwarmStore.getState().initSession('demo');
    const { send } = await stream.promise;
    send(frame('agent_event', 1, deliveryEvent('first')));
    await vi.waitFor(() => {
      expect(refresh).toHaveBeenCalledTimes(1);
    });
    send(frame('agent_event', 2, deliveryEvent('second')));
    send(frame('agent_event', 3, deliveryEvent('third')));
    await vi.waitFor(() => {
      expect(useSwarmStore.getState().events).toHaveLength(3);
    });
    expect(refresh).toHaveBeenCalledTimes(1);

    stale.resolve(Response.json(initial));
    await vi.waitFor(() => {
      expect(useSwarmStore.getState().snapshot?.simTime).toBe(120);
    });
    expect(refresh).toHaveBeenCalledTimes(2);
  });
});
