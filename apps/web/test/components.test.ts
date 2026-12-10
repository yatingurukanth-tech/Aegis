import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { App } from '../src/App.js';
import { createMockEvents, createMockSnapshot } from '../src/lib/mockSse.js';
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
});
