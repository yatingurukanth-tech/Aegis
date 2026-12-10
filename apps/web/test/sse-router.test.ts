import { describe, expect, it, vi } from 'vitest';
import { parseModeFromPath } from '../src/lib/router.js';
import { SseClient } from '../src/lib/sse.js';
import { createMockSnapshot } from '../src/lib/mockSse.js';
import { useSwarmStore } from '../src/store/useSwarmStore.js';

describe('P29 router, SSE client & Zustand store', () => {
  it('parses /demo and /live paths cleanly', () => {
    expect(parseModeFromPath('/')).toBe('demo');
    expect(parseModeFromPath('/demo')).toBe('demo');
    expect(parseModeFromPath('/live')).toBe('live');
    expect(parseModeFromPath('/live/status')).toBe('live');
  });

  it('triggers onSessionNotFound when SSE stream returns 404', async () => {
    const onNotFound = vi.fn();
    const mockFetch: typeof fetch = vi.fn(() =>
      Promise.resolve(new Response('Not found', { status: 404 })),
    );

    const client = new SseClient({
      url: '/api/sessions/missing/stream',
      fetchImpl: mockFetch,
      onMessage: vi.fn(),
      onSessionNotFound: onNotFound,
    });

    client.start();
    await new Promise((r) => setTimeout(r, 20));
    expect(onNotFound).toHaveBeenCalledTimes(1);
    client.close();
  });

  it('tracks Last-Event-ID from SSE frames', async () => {
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('id: 42\nevent: tick\ndata: {"seq":42}\n\n'));
        controller.close();
      },
    });
    const mockFetch: typeof fetch = vi.fn(() =>
      Promise.resolve(
        new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } }),
      ),
    );
    const messages: Array<{ id?: string; event: string; data: string }> = [];
    const client = new SseClient({
      url: '/api/sessions/s1/stream',
      fetchImpl: mockFetch,
      onMessage: (m) => messages.push(m),
    });

    client.start();
    await new Promise((r) => setTimeout(r, 30));
    client.close();

    expect(messages.length).toBeGreaterThanOrEqual(1);
    expect(messages[0]?.id).toBe('42');
    expect(client.getLastEventId()).toBe('42');
  });

  it('updates Zustand store on snapshot and tick', () => {
    const snap = createMockSnapshot('demo');
    useSwarmStore.getState().applySnapshot(snap);
    expect(useSwarmStore.getState().snapshot?.sessionId).toBe(snap.sessionId);

    useSwarmStore.getState().applyTick({
      seq: 99,
      simTime: 1600,
      running: true,
      speed: 2,
      vehicles: [
        {
          id: 'veh-tanker-1',
          lat: 17.4,
          lng: 78.5,
          state: 'enroute',
          progressM: 5000,
        },
      ],
      zones: [{ id: 'musi-puranapul', danger: 4, closure: true }],
    });

    const updated = useSwarmStore.getState().snapshot;
    expect(updated?.simTime).toBe(1600);
    expect(updated?.speed).toBe(2);
    expect(updated?.zoneStates['musi-puranapul']?.danger).toBe(4);
    expect(updated?.vehicles.find((v) => v.id === 'veh-tanker-1')?.progressM).toBe(5000);
  });

  it('backs off reconnects when an empty 200 stream closes immediately', async () => {
    vi.useFakeTimers();
    try {
      const mockFetch: typeof fetch = vi.fn(() =>
        Promise.resolve(
          new Response(
            new ReadableStream({
              start(c) {
                c.close();
              },
            }),
            { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
          ),
        ),
      );
      const client = new SseClient({
        url: '/api/sessions/s1/stream',
        fetchImpl: mockFetch,
        onMessage: vi.fn(),
      });
      client.start();
      await vi.advanceTimersByTimeAsync(100);
      expect(mockFetch).toHaveBeenCalledTimes(1);
      // After 400ms first backoff fires (attempt 2), then 800ms before attempt 3
      await vi.advanceTimersByTimeAsync(450);
      expect(mockFetch).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(450);
      expect(mockFetch).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(400);
      expect(mockFetch).toHaveBeenCalledTimes(3);
      client.close();
    } finally {
      vi.useRealTimers();
    }
  });
});
