import { describe, expect, it } from 'vitest';
import {
  CLOUDBURST_SCENARIO,
  SEED_CAMPS,
  SEED_DEPOTS,
  SEED_FLEET,
  SEED_ZONES,
  advanceVehicle,
  applyWorldAction,
  availableStock,
  commitStock,
  createInitialWorld,
  encodePolyline,
  hazardInflationM,
  mulberry32,
  planFulfillment,
  releaseStock,
  reserveStock,
  rulesClosure,
  rulesDanger,
  stepHysteresis,
  stepWorld,
} from '../src/index.js';

describe('rules, inventory, motion, and cloudburst scenario', () => {
  it('computes rulesDanger with underpass bump and 2-step hysteresis', () => {
    expect(rulesDanger({ kind: 'river', rainMmH: 0, rain24hMm: 10, dischargeRatio: 1 })).toBe(0);
    expect(rulesDanger({ kind: 'river', rainMmH: 10, rain24hMm: 20, dischargeRatio: 7 })).toBe(3);
    // Underpass bump: 18 mm/h -> rateLevel 2 + bump 1 = 3
    expect(rulesDanger({ kind: 'underpass', rainMmH: 18, rain24hMm: 30 })).toBe(3);
    expect(rulesClosure(2, 0.75)).toBe(true);
    expect(rulesClosure(0, 0.9)).toBe(false);

    expect(hazardInflationM(2)).toBe(200);
    expect(hazardInflationM(3)).toBe(400);

    let hyst = stepHysteresis({ active: false, belowStreak: 0 }, true);
    expect(hyst.active).toBe(true);
    expect(hyst.changed).toBe(true);

    // First below-threshold step stays active
    hyst = stepHysteresis(hyst, false);
    expect(hyst.active).toBe(true);
    expect(hyst.belowStreak).toBe(1);
    expect(hyst.changed).toBe(false);

    // Second consecutive below-threshold step clears
    hyst = stepHysteresis(hyst, false);
    expect(hyst.active).toBe(false);
    expect(hyst.changed).toBe(true);
  });

  it('splits water orders across depots when Central depot has a shortfall', () => {
    const camp = SEED_CAMPS.find((c) => c.id === 'camp-malakpet');
    expect(camp).toBeDefined();
    if (!camp) return;

    const { candidates, backordered } = planFulfillment(
      {
        id: 'req-split',
        campId: camp.id,
        items: { water_l: 4000, food_kits: 100 },
        priority: 'high',
        createdSim: 120,
      },
      SEED_DEPOTS,
      camp,
    );

    expect(backordered).toBe(false);
    expect(candidates.length).toBeGreaterThanOrEqual(1);
    expect(candidates.length).toBeLessThanOrEqual(3);
    const planA = candidates[0];
    expect(planA?.depots.length).toBeGreaterThan(1);
    expect(planA?.fillPct).toBe(100);

    const central = SEED_DEPOTS[0];
    expect(central).toBeDefined();
    if (!central) return;
    const res = reserveStock(central, { water_l: 500 });
    expect(res.ok).toBe(true);
    expect(availableStock(res.depot).water_l).toBe(central.stock.water_l - 500);

    const committed = commitStock(res.depot, { water_l: 500 });
    expect(committed.stock.water_l).toBe(central.stock.water_l - 500);
    expect(availableStock(committed).water_l).toBe(central.stock.water_l - 500);

    const released = releaseStock(res.depot, { water_l: 500 });
    expect(availableStock(released).water_l).toBe(central.stock.water_l);
  });

  it('advances vehicles at 30 km/h and produces deterministic cloudburst curves', () => {
    const rng1 = mulberry32(42);
    const rng2 = mulberry32(42);
    expect([rng1(), rng1(), rng1()]).toEqual([rng2(), rng2(), rng2()]);

    const peakWeather = CLOUDBURST_SCENARIO.weatherAt(1800, 'cell-centre', 42, null);
    expect(peakWeather.rainMmH).toBeGreaterThan(55);
    expect(CLOUDBURST_SCENARIO.riverAt(2100).dischargeRatio).toBeCloseTo(8, 1);
    expect(CLOUDBURST_SCENARIO.events).toHaveLength(3);

    const firstFleet = SEED_FLEET[0];
    expect(firstFleet).toBeDefined();
    if (!firstFleet) return;
    const veh = { ...firstFleet, state: 'enroute' as const, routeId: 'r-1' };
    const route = {
      id: 'r-1',
      fromId: 'a',
      toId: 'b',
      polyline: encodePolyline([
        { lat: 17.47, lng: 78.51 },
        { lat: 17.48, lng: 78.51 },
      ]),
      distanceM: 1112,
      durationS: 133,
      variant: 'baseline' as const,
      source: 'fallback' as const,
      hazardsHit: [],
    };
    const stepped = advanceVehicle(veh, route, 60);
    expect(stepped.arrived).toBe(false);
    expect(stepped.vehicle.progressM).toBeCloseTo(500, 0);

    const arrived = advanceVehicle(stepped.vehicle, route, 120);
    expect(arrived.arrived).toBe(true);
    expect(arrived.vehicle.state).toBe('delivered');
    expect(SEED_ZONES.length).toBe(12);

    const central = SEED_DEPOTS[0];
    if (central) {
      expect(reserveStock(central, { water_l: -50 }).ok).toBe(false);
    }

    // stepWorld transitions order and request status to delivered when vehicle arrives
    let world = createInitialWorld({ sessionId: 's-deliv', mode: 'demo' });
    world = applyWorldAction(world, {
      type: 'add_request',
      request: {
        id: 'req-deliv',
        campId: 'camp-malakpet',
        items: { water_l: 500 },
        priority: 'normal',
        createdSim: 0,
        status: 'dispatched',
      },
    });
    world = applyWorldAction(world, {
      type: 'upsert_order',
      order: {
        id: 'po-deliv',
        requestId: 'req-deliv',
        campId: 'camp-malakpet',
        lines: [{ depotId: 'dep-central-bolarum', item: 'water_l', qty: 500 }],
        shortfall: {},
        rationale: 'Test',
        decisionId: 'dec-test',
        status: 'dispatched',
      },
    });
    world = applyWorldAction(world, { type: 'upsert_route', route });
    world = applyWorldAction(world, {
      type: 'update_vehicle',
      vehicle: { ...firstFleet, state: 'enroute', routeId: route.id, orderId: 'po-deliv' },
    });
    const steppedWorld = stepWorld(world, 10);
    expect(steppedWorld.arrivedVehicleIds).toContain(firstFleet.id);
    expect(steppedWorld.world.orders[0]?.status).toBe('delivered');
    expect(steppedWorld.world.requests[0]?.status).toBe('delivered');
  });
});
