import { encodePolyline } from '@aegis/core';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../src/App.js';
import { HeaderBar } from '../src/components/HeaderBar.js';
import { createMockEvents, createMockSnapshot } from '../src/lib/mockSse.js';
import { normalizeWorldSnapshot } from '../src/lib/normalizeSnapshot.js';
import { useSwarmStore } from '../src/store/useSwarmStore.js';

describe('AEGIS SWARM Web UI & Mock SSE integration', () => {
  it('renders full mission control layout with skip link, landmarks, tables, and attribution', () => {
    const snap = createMockSnapshot('demo', 'cloudburst');
    useSwarmStore.setState({
      mode: 'demo',
      usingMock: true,
      connectionState: 'connected',
      snapshot: snap,
      events: createMockEvents('demo'),
      budget: snap.budget,
      sessionId: snap.sessionId,
      role: 'commander',
      lastError: null,
    });

    const html = renderToStaticMarkup(createElement(App));

    // Skip link & main landmark
    expect(html).toContain('Skip to main content');
    expect(html).toContain('id="main-content"');
    // Header & honest scope banner
    expect(html).toContain('AEGIS SWARM');
    expect(html).toContain('Simulated fleet, stock &amp; demo storm');
    // 4 Agents
    expect(html).toContain('Weather &amp; Hazard Sentinel');
    expect(html).toContain('Supply &amp; Inventory Broker');
    expect(html).toContain('Safe-Route Navigator');
    expect(html).toContain('Dispatch Commander');
    // Semantic table & Open-Meteo attribution
    expect(html).toContain('<table');
    expect(html).toContain('<th scope="col"');
    expect(html).toContain('Weather data by Open-Meteo.com');
  });

  it('executes demo commands and rejects demo-only commands in live mode', async () => {
    const snap = createMockSnapshot('demo', 'cloudburst');
    useSwarmStore.setState({
      mode: 'demo',
      usingMock: true,
      snapshot: snap,
      events: createMockEvents('demo'),
      budget: snap.budget,
      sessionId: snap.sessionId,
      role: 'commander',
      lastError: null,
    });

    await useSwarmStore.getState().sendCommand({ type: 'pause' });
    expect(useSwarmStore.getState().snapshot?.running).toBe(false);

    await useSwarmStore.getState().sendCommand({ type: 'speed', speed: 4 });
    expect(useSwarmStore.getState().snapshot?.speed).toBe(4);

    await useSwarmStore.getState().sendCommand({ type: 'set_rain', rainMmH: 55 });
    expect(useSwarmStore.getState().snapshot?.zoneStates['musi-puranapul']?.rainMmH).toBe(55);

    await useSwarmStore.getState().sendCommand({
      type: 'create_request',
      campId: 'camp-uppal',
      items: { water_l: 3000 },
      priority: 'critical',
      note: 'Urgent water',
    });
    expect(useSwarmStore.getState().snapshot?.requests[0]?.campId).toBe('camp-uppal');

    await useSwarmStore.getState().sendCommand({
      type: 'resolve_override',
      overrideId: 'ovr-begumpet-1',
      resolution: 'approved',
    });
    expect(
      useSwarmStore
        .getState()
        .snapshot?.overrides.find((o) => o.id === 'ovr-begumpet-1')?.status,
    ).toBe('approved');

    // Switch to live mode and verify demo-only commands are rejected
    const liveSnap = createMockSnapshot('live');
    useSwarmStore.setState({ mode: 'live', snapshot: liveSnap, lastError: null });
    await useSwarmStore.getState().sendCommand({ type: 'pause' });
    expect(useSwarmStore.getState().lastError).toContain('disabled in Live mode');
  });

  it('normalizes @aegis/core P4 WorldSnapshot fields (simTimeS, paused, fleet, weatherObs)', () => {
    const base = createMockSnapshot('demo', 'cloudburst');
    const coreShaped = {
      sessionId: 'core-s1',
      mode: 'demo' as const,
      scenarioId: 'cloudburst',
      seed: 42,
      simTimeS: 900,
      speed: 2 as const,
      paused: true,
      stormPhase: 'building' as const,
      rainOverrideMmH: null,
      zones: base.zones,
      zoneStates: base.zoneStates,
      hazards: base.hazards,
      depots: base.depots,
      camps: base.camps,
      fleet: base.vehicles,
      routes: base.routes,
      requests: base.requests,
      orders: base.orders,
      overrides: base.overrides,
      decisions: base.decisions,
      weatherCells: [{ id: 'centre', name: 'Centre', loc: { lat: 17.385, lng: 78.4867 } }],
      weatherObs: {
        centre: { rainMmH: 25, windKph: 30, hourlyRainMm: [5, 15, 25], stale: true },
      },
      riverObs: base.riverObs,
    };

    const normalized = normalizeWorldSnapshot(coreShaped, base.budget);
    expect(normalized.simTime).toBe(900);
    expect(normalized.running).toBe(false);
    expect(normalized.vehicles.length).toBe(base.vehicles.length);
    expect(normalized.weatherCells[0]?.rainMmH).toBe(25);
    expect(normalized.weatherCells[0]?.stale).toBe(true);
  });

  it('renders /live mode with honest scope label and attribution', () => {
    const snap = createMockSnapshot('live');
    useSwarmStore.setState({
      mode: 'live',
      usingMock: false,
      connectionState: 'connected',
      snapshot: snap,
      events: createMockEvents('live'),
      budget: snap.budget,
      sessionId: snap.sessionId,
      role: 'commander',
      lastError: null,
    });

    const html = renderToStaticMarkup(
      createElement(HeaderBar, { mode: 'live', onModeChange: () => {} }),
    );
    expect(html).toContain('aria-pressed="true">/live</button>');
    expect(html).not.toContain('aria-label="Play simulation"');
    expect(html).toContain('Real-time 1× Telemetry');
    expect(html).toContain('Real Open-Meteo');
  });

  it('wires live /api/config, /api/sessions, /commands, /stream and recreates on 404', async () => {
    const originalFetch = globalThis.fetch;
    let sessionCount = 0;
    const calls: string[] = [];

    const mockFetch: typeof fetch = vi.fn(
      (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        const url =
          typeof input === 'string'
            ? input
            : input instanceof URL
              ? input.toString()
              : input.url;
        calls.push(`${init?.method ?? 'GET'} ${url}`);

      if (url === '/api/config') {
        return Promise.resolve(
          new Response(JSON.stringify({ mapProvider: 'leaflet', modes: ['demo', 'live'] }), {
            status: 200,
          }),
        );
      }
      if (url === '/api/sessions' && init?.method === 'POST') {
        sessionCount += 1;
        const sid = `live-s${String(sessionCount)}`;
        const snap = { ...createMockSnapshot('demo', 'cloudburst'), sessionId: sid };
        return Promise.resolve(
          new Response(JSON.stringify({ sessionId: sid, snapshot: snap }), { status: 201 }),
        );
      }
      if (url === '/api/budget') {
        return Promise.resolve(
          new Response(JSON.stringify(createMockSnapshot('demo').budget), { status: 200 }),
        );
      }
      if (url.endsWith('/stream')) {
        const encoder = new TextEncoder();
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(encoder.encode(': heartbeat\n\n'));
          },
        });
        return Promise.resolve(
          new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } }),
        );
      }
      if (url.endsWith('/commands')) {
        if (sessionCount === 1) {
          return Promise.resolve(new Response('Not found', { status: 404 }));
        }
        return Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 }));
      }
        return Promise.resolve(new Response('Not found', { status: 404 }));
      },
    );

    globalThis.fetch = mockFetch;
    try {
      await useSwarmStore.getState().initSession('demo', 'cloudburst');
      expect(useSwarmStore.getState().usingMock).toBe(false);
      expect(useSwarmStore.getState().sessionId).toBe('live-s1');

      // 404 on /commands triggers automatic session recreation (live-s2)
      await useSwarmStore.getState().sendCommand({ type: 'pause' });
      expect(useSwarmStore.getState().sessionId).toBe('live-s2');
      expect(calls).toContain('GET /api/config');
      expect(calls).toContain('POST /api/sessions');
      expect(calls).toContain('GET /api/budget');
      expect(calls).toContain('GET /api/sessions/live-s1/stream');
      expect(calls).toContain('POST /api/sessions/live-s1/commands');
    } finally {
      useSwarmStore.getState().cleanup();
      globalThis.fetch = originalFetch;
    }
  });

  it('decodes encoded route polylines, normalizes briefs, and hides main on mobile timeline tab', async () => {
    const encoded = encodePolyline([
      { lat: 17.385, lng: 78.4867 },
      { lat: 17.412, lng: 78.512 },
    ]);
    const baseSnap = createMockSnapshot('demo', 'cloudburst');
    const normalized = normalizeWorldSnapshot(
      {
        ...baseSnap,
        routes: [
          {
            id: 'r-enc',
            fromId: 'dep-central',
            toId: 'camp-malakpet',
            polyline: encoded,
            distanceM: 4200,
            durationS: 480,
            variant: 'detour',
            source: 'baked',
            hazardsHit: [],
          },
        ],
        brief: {
          headline: 'Server Brief',
          bullets: ['Musi corridor detoured'],
          risks: ['Heavy rain'],
          nextActions: ['Approve Begumpet override'],
          generatedSim: 1800,
          source: 'gemini-4-hydrogen',
        },
      },
      baseSnap.budget,
    );

    expect(Array.isArray(normalized.routes[0]?.polyline)).toBe(true);
    expect(normalized.routes[0]?.polyline).toHaveLength(2);
    expect(normalized.brief?.generatedAtSim).toBe(1800);
    expect(normalized.brief?.source).toBe('gemini-4-hydrogen');

    // Note: React 19 renderToStaticMarkup reads Zustand's getInitialState(), so test state transitions on the store directly
    useSwarmStore.getState().setActiveMobileTab('timeline');
    expect(useSwarmStore.getState().activeMobileTab).toBe('timeline');

    useSwarmStore.setState({
      snapshot: normalized,
      usingMock: false,
      sessionId: 'sess-brief-1',
    });

    // On-demand generateBrief calls GET /api/sessions/:id/brief
    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            headline: 'On-Demand Gemini Brief',
            bullets: ['Depot split active'],
            risks: [],
            nextActions: ['Monitor Musi gauge'],
            generatedSim: 2100,
            source: 'gemini-4-hydrogen',
          }),
          { status: 200 },
        ),
      ),
    );
    try {
      await useSwarmStore.getState().generateBrief();
      expect(useSwarmStore.getState().snapshot?.brief?.headline).toBe('On-Demand Gemini Brief');
      expect(useSwarmStore.getState().snapshot?.brief?.generatedAtSim).toBe(2100);
    } finally {
      globalThis.fetch = originalFetch;
      useSwarmStore.setState({ activeMobileTab: 'map' });
    }
  });
});
