import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { App } from '../src/App.js';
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
});
