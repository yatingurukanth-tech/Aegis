import { describe, expect, it } from 'vitest';
import {
  BrokerAgent,
  CommanderAgent,
  MessageBus,
  NavigatorAgent,
  SentinelAgent,
  applyWorldAction,
  createInitialWorld,
  type DecisionEnginePort,
} from '../src/index.js';

describe('MessageBus and 4 autonomous agents', () => {
  it('maintains a 500-event ring buffer, replays since seq, and isolates agent errors', async () => {
    let world = createInitialWorld({ sessionId: 'sess-bus', mode: 'demo' });
    const bus = new MessageBus({
      getWorld: () => world,
      dispatch: (action) => {
        world = applyWorldAction(world, action);
      },
      bufferCapacity: 5,
    });

    bus.register({
      id: 'sentinel',
      name: 'Faulty Sentinel',
      onEvent() {
        throw new Error('simulated agent crash');
      },
    });

    for (let i = 0; i < 6; i += 1) {
      bus.emit({
        agent: 'system',
        type: 'weather.updated',
        summary: `Obs ${String(i)}`,
        payload: { i },
      });
    }

    await bus.drain();

    // Buffer capacity 5 keeps only the most recent 5 events
    expect(bus.getEvents()).toHaveLength(5);
    expect(bus.getEvents().some((e) => e.type === 'agent.error')).toBe(true);
    expect(bus.getEventsSince(bus.getLatestSeq() - 2)).toHaveLength(2);
  });

  it('runs Sentinel, Broker, Navigator, and Commander end-to-end with low-confidence override', async () => {
    let world = createInitialWorld({ sessionId: 'sess-agents', mode: 'demo' });

    // Force low confidence on Commander release to verify Override Queue + HOLD
    const lowConfCommanderEngine: DecisionEnginePort = {
      decide(req) {
        const answers = req.rules ? req.rules() : {};
        if (req.purpose === 'commander') {
          answers.release = {
            type: 'choice',
            top: 'go',
            probs: { go: 0.55, hold: 0.3, escalate_human: 0.15 },
            confidence: 0.55,
          };
          return Promise.resolve({
            id: 'dec-low',
            provider: 'clef',
            answers,
            lowConfidence: ['release'],
            cached: false,
            latencyMs: 12,
          });
        }
        return Promise.resolve({
          id: `dec-${req.purpose}`,
          provider: 'clef-flash',
          answers,
          lowConfidence: [],
          cached: false,
          latencyMs: 8,
        });
      },
    };

    const bus = new MessageBus({
      getWorld: () => world,
      dispatch: (action) => {
        world = applyWorldAction(world, action);
      },
      decisionEngine: lowConfCommanderEngine,
    });

    bus.register(new SentinelAgent());
    bus.register(new BrokerAgent());
    bus.register(new NavigatorAgent());
    bus.register(new CommanderAgent());

    // 1. Trigger heavy rain on cell-centre -> Sentinel activates Musi hazards
    const nextObs = { ...world.weatherObs };
    nextObs['cell-centre'] = {
      cellId: 'cell-centre',
      rainMmH: 45,
      rainNext3hMm: 90,
      rain24hMm: 130,
      windKph: 35,
      rainTrend: 'rising',
      observedAt: new Date(1000).toISOString(),
    };
    world = applyWorldAction(world, {
      type: 'upsert_weather',
      obs: nextObs,
      riverObs: {
        stationId: 'musi-puranapul-gauge',
        dischargeM3s: 110,
        baselineMedianM3s: 18.5,
        dischargeRatio: 6.0,
      },
    });
    bus.emit({
      agent: 'system',
      type: 'weather.updated',
      summary: 'Heavy storm cell-centre',
      payload: {},
    });
    await bus.drain();

    expect(world.hazards.length).toBeGreaterThan(0);

    // 2. Request relief for Malakpet (4000L water -> Central depot shortfall -> split order)
    //    Commander gets low confidence (0.55 < 0.70) -> creates OverrideItem + holds order
    world = applyWorldAction(world, {
      type: 'add_request',
      request: {
        id: 'req-1',
        campId: 'camp-malakpet',
        items: { water_l: 4000, food_kits: 80 },
        priority: 'high',
        createdSim: 60,
        status: 'pending',
      },
    });
    bus.emit({
      agent: 'system',
      type: 'order.requested',
      summary: 'Relief request req-1',
      payload: { requestId: 'req-1' },
    });
    await bus.drain();

    expect(world.orders).toHaveLength(1);
    expect(world.kpis.splitOrdersCount).toBe(1);
    expect(world.overrides).toHaveLength(1);
    expect(world.overrides[0]?.status).toBe('pending');
    expect(world.orders[0]?.status).toBe('held');

    // 3. Approve override -> Commander dispatches vehicle & Navigator checks route
    const ovr = world.overrides[0];
    const order = world.orders[0];
    expect(ovr).toBeDefined();
    expect(order).toBeDefined();
    if (!ovr || !order) return;

    world = applyWorldAction(world, {
      type: 'upsert_override',
      item: { ...ovr, status: 'approved', resolvedBy: 'human-commander' },
    });
    bus.emit({
      agent: 'human',
      type: 'override.resolved',
      summary: `Approved ${ovr.id}`,
      payload: {
        overrideId: ovr.id,
        orderId: order.id,
        resolution: 'approved',
      },
    });
    await bus.drain();

    const dispatched = world.fleet.find((v) => v.orderId === order.id);
    expect(dispatched).toBeDefined();
    expect(dispatched?.state).toBe('enroute');
    expect(world.kpis.overridesResolved).toBe(1);
    expect(world.kpis.hazardExposureSeconds).toBe(0);
    expect(bus.getEvents().some((e) => e.type === 'agent.handoff')).toBe(true);
  });

  it('prevents Navigator infinite reroute loops inside enclosing hazards and respects pending overrides', async () => {
    let world = createInitialWorld({ sessionId: 'sess-nav-guard', mode: 'demo' });
    const bus = new MessageBus({
      getWorld: () => world,
      dispatch: (action) => {
        world = applyWorldAction(world, action);
      },
    });
    bus.register(new NavigatorAgent());

    const hazardZone = world.zones[0];
    expect(hazardZone).toBeDefined();
    if (!hazardZone) return;

    world = applyWorldAction(world, {
      type: 'upsert_hazard',
      hazard: {
        id: 'haz-enclosing',
        zoneId: hazardZone.id,
        polygon: hazardZone.polygon,
        level: 3,
        activatedSim: 0,
      },
    });

    // Vehicle already on a detour route exiting an enclosing hazard must not loop route.blocked
    world = applyWorldAction(world, {
      type: 'upsert_route',
      route: {
        id: 'rt-detour-exit',
        fromId: 'dep-central-bolarum',
        toId: 'camp-malakpet',
        polyline: 'obsiBo~d~M~rNnzD',
        distanceM: 5000,
        durationS: 600,
        variant: 'detour',
        source: 'fallback',
        hazardsHit: [],
      },
    });
    const baseVeh = world.fleet[0];
    const holdVeh = world.fleet[1];
    expect(baseVeh && holdVeh).toBeDefined();
    if (!baseVeh || !holdVeh) return;

    world = applyWorldAction(world, {
      type: 'update_vehicle',
      vehicle: {
        ...baseVeh,
        state: 'enroute',
        loc: hazardZone.center,
        routeId: 'rt-detour-exit',
        targetCampId: 'camp-malakpet',
      },
    });

    // Holding vehicle with a pending OverrideItem must not be auto-resumed
    world = applyWorldAction(world, {
      type: 'upsert_override',
      item: {
        id: 'ovr-hold-guard',
        decisionId: 'dec-hold-guard',
        questionId: 'release',
        summary: 'Confirm dispatch',
        context: 'Pending approval',
        options: ['approve', 'reject', 'hold'],
        safeDefault: 'hold',
        status: 'pending',
        createdSim: 0,
      },
    });
    world = applyWorldAction(world, {
      type: 'upsert_order',
      order: {
        id: 'po-hold-guard',
        requestId: 'req-hold-guard',
        campId: 'camp-uppal',
        lines: [{ depotId: 'dep-central-bolarum', item: 'water_l', qty: 500 }],
        shortfall: {},
        rationale: 'Held',
        decisionId: 'dec-hold-guard',
        status: 'held',
      },
    });
    world = applyWorldAction(world, {
      type: 'update_vehicle',
      vehicle: {
        ...holdVeh,
        state: 'holding',
        orderId: 'po-hold-guard',
        targetCampId: 'camp-uppal',
      },
    });

    await bus.tick();
    expect(bus.getEvents().some((e) => e.type === 'route.blocked')).toBe(false);
    expect(world.fleet.find((v) => v.id === holdVeh.id)?.state).toBe('holding');
  });
});
