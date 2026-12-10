import { describe, expect, it, vi } from 'vitest';
import type { Hazard } from '@aegis/core';
import { BudgetGovernor } from '../src/budget/index.js';
import {
  RoutingService,
  decodePolyline,
  encodePolyline,
  polylineIntersectsPolygon,
} from '../src/routing/index.js';

describe('RoutingService', () => {
  const from = { id: 'dep-central-bolarum', loc: { lat: 17.47, lng: 78.51 } };
  const to = { id: 'camp-mehdipatnam', loc: { lat: 17.395, lng: 78.43 } };

  it('serves baked routes with zero external network calls', async () => {
    const fetchMock = vi.fn() as unknown as typeof fetch;
    const router = new RoutingService({
      fetchFn: fetchMock,
      bakedRoutes: [
        {
          fromId: from.id,
          toId: to.id,
          variant: 'baseline',
          polyline: encodePolyline([from.loc, to.loc]),
          distanceM: 12000,
          durationS: 1440,
        },
      ],
    });

    const candidates = await router.getCandidates(from, to);
    expect(candidates).toHaveLength(1);
    expect(candidates[0]?.source).toBe('baked');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('uses Google Routes when key & budget allow, caches for 6h, and falls back to OSRM on cap', async () => {
    const googlePoly = encodePolyline([from.loc, { lat: 17.43, lng: 78.47 }, to.loc]);
    const osrmPoly = encodePolyline([from.loc, { lat: 17.44, lng: 78.46 }, to.loc]);

    const fetchMock = vi.fn((input: Parameters<typeof fetch>[0]) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('routes.googleapis.com')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              routes: [
                {
                  distanceMeters: 13500,
                  duration: '1200s',
                  polyline: { encodedPolyline: googlePoly },
                },
              ],
            }),
            { status: 200 },
          ),
        );
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            code: 'Ok',
            routes: [{ distance: 14100, duration: 1123, geometry: osrmPoly }],
          }),
          { status: 200 },
        ),
      );
    }) as unknown as typeof fetch;

    const budget = new BudgetGovernor({ mapsDailyCap: 1 });
    const router = new RoutingService({
      providerMode: 'auto',
      mapsApiKey: 'maps-test',
      bakedRoutes: [],
      budget,
      fetchFn: fetchMock,
    });

    // First call hits Google Routes and records 1 maps_call
    const c1 = await router.getCandidates(from, to);
    expect(c1[0]?.source).toBe('google');
    expect(c1[0]?.durationS).toBe(1200);
    expect(budget.snapshot().mapsCallsUsed).toBe(1);

    // Second call with same endpoints hits 6h cache -> still 1 fetch
    const c2 = await router.getCandidates(from, to);
    expect(c2[0]?.source).toBe('google');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Different destination: budget cap reached -> skips Google Routes and uses OSRM
    const c3 = await router.getCandidates(from, {
      id: 'camp-uppal',
      loc: { lat: 17.4, lng: 78.56 },
    });
    expect(c3[0]?.source).toBe('osrm');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('finds a perpendicular bypass detour when baseline hits an active hazard, or returns NO_SAFE_ROUTE', async () => {
    const hazard: Hazard = {
      id: 'haz-mid',
      zoneId: 'begumpet',
      level: 3,
      activatedSim: 10,
      polygon: [
        { lat: 17.425, lng: 78.46 },
        { lat: 17.44, lng: 78.46 },
        { lat: 17.44, lng: 78.48 },
        { lat: 17.425, lng: 78.48 },
      ],
    };

    const router = new RoutingService({
      providerMode: 'baked',
      bakedRoutes: [
        {
          fromId: from.id,
          toId: to.id,
          variant: 'baseline',
          polyline: encodePolyline([from.loc, to.loc]),
          distanceM: 12000,
          durationS: 1440,
        },
      ],
    });

    // Verify baseline actually intersects hazard
    expect(
      polylineIntersectsPolygon(decodePolyline(encodePolyline([from.loc, to.loc])), hazard.polygon),
    ).toBe(true);

    const res = await router.findSafeRoute(from, to, [hazard], { vehicleId: 'veh-1' });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.route.variant).toBe('detour');
      expect(res.route.hazardsHit).toHaveLength(0);
      expect(res.route.vehicleId).toBe('veh-1');
    }

    // Huge hazard covering everything -> NO_SAFE_ROUTE
    const giantHazard: Hazard = {
      id: 'haz-all',
      zoneId: 'citywide',
      level: 4,
      activatedSim: 10,
      polygon: [
        { lat: 17.0, lng: 78.0 },
        { lat: 18.0, lng: 78.0 },
        { lat: 18.0, lng: 79.0 },
        { lat: 17.0, lng: 79.0 },
      ],
    };
    const blocked = await router.findSafeRoute(from, to, [giantHazard]);
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) {
      expect(blocked.reason).toBe('NO_SAFE_ROUTE');
      expect(blocked.hazardsHit).toContain('haz-all');
    }
  });
});
