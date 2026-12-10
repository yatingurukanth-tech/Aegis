import { describe, expect, it } from 'vitest';
import {
  bearingDeg,
  circleToPolygon,
  decodePolyline,
  destinationPoint,
  encodePolyline,
  haversineM,
  inflatePolygon,
  interpolateAlong,
  pointInPolygon,
  polylineIntersectsPolygon,
  polylineLengthM,
  segmentsIntersect,
} from '../src/index.js';

describe('geo utilities', () => {
  it('computes haversine distance and bearing accurately', () => {
    const a = { lat: 17.385, lng: 78.4867 };
    const b = { lat: 17.441, lng: 78.464 };
    const dist = haversineM(a, b);
    expect(dist).toBeGreaterThan(6000);
    expect(dist).toBeLessThan(7000);

    const brng = bearingDeg(a, b);
    expect(brng).toBeGreaterThan(330);
    expect(brng).toBeLessThan(355);
  });

  it('encodes and decodes canonical Google polyline round-trip', () => {
    // Canonical Google polyline example: (38.5, -120.2), (40.7, -120.95), (43.252, -126.453)
    const canonical = '_p~iF~ps|U_ulLnnqC_mqNvxq`@';
    const decoded = decodePolyline(canonical);
    expect(decoded).toHaveLength(3);
    expect(decoded[0]).toEqual({ lat: 38.5, lng: -120.2 });
    expect(decoded[1]).toEqual({ lat: 40.7, lng: -120.95 });
    expect(decoded[2]).toEqual({ lat: 43.252, lng: -126.453 });

    expect(encodePolyline(decoded)).toBe(canonical);
  });

  it('detects point-in-polygon, segment intersection, and polyline-polygon crossing', () => {
    const center = { lat: 17.369, lng: 78.47 };
    const poly = circleToPolygon(center, 500, 12);
    expect(pointInPolygon(center, poly)).toBe(true);
    expect(pointInPolygon({ lat: 17.5, lng: 78.6 }, poly)).toBe(false);

    expect(
      segmentsIntersect(
        { lat: 0, lng: 0 },
        { lat: 1, lng: 1 },
        { lat: 0, lng: 1 },
        { lat: 1, lng: 0 },
      ),
    ).toBe(true);

    // Line crossing directly over Musi Puranapul center
    expect(
      polylineIntersectsPolygon(
        [
          { lat: 17.35, lng: 78.47 },
          { lat: 17.39, lng: 78.47 },
        ],
        poly,
      ),
    ).toBe(true);

    // Line well north of Musi Puranapul
    expect(
      polylineIntersectsPolygon(
        [
          { lat: 17.45, lng: 78.45 },
          { lat: 17.46, lng: 78.5 },
        ],
        poly,
      ),
    ).toBe(false);
  });

  it('inflates polygons radially and interpolates along polylines', () => {
    const center = { lat: 17.4, lng: 78.45 };
    const base = circleToPolygon(center, 400, 8);
    const inflated = inflatePolygon(base, 200);
    const firstBase = base[0];
    const firstInf = inflated[0];
    expect(firstBase).toBeDefined();
    expect(firstInf).toBeDefined();
    if (firstBase && firstInf) {
      expect(haversineM(center, firstInf)).toBeGreaterThan(haversineM(center, firstBase));
    }

    const line = [
      { lat: 17.38, lng: 78.48 },
      { lat: 17.39, lng: 78.48 },
    ];
    const total = polylineLengthM(line);
    const mid = interpolateAlong(line, total / 2);
    expect(mid.done).toBe(false);
    expect(mid.point.lat).toBeCloseTo(17.385, 3);

    const end = interpolateAlong(line, total + 100);
    expect(end.done).toBe(true);
    expect(end.clampedM).toBeCloseTo(total, 1);

    const exactEnd = interpolateAlong(line, total);
    expect(exactEnd.done).toBe(true);

    // Small negative delta rounding to 0 must encode cleanly without corrupt ASCII '>'
    const tinyNeg = encodePolyline([
      { lat: 17.38, lng: 78.48 },
      { lat: 17.3799999, lng: 78.48 },
    ]);
    expect(decodePolyline(tinyNeg)[1]).toEqual({ lat: 17.38, lng: 78.48 });

    // Antimeridian destinationPoint always keeps lng within [-180, 180]
    const wrapped = destinationPoint({ lat: 0, lng: -179.9 }, 50_000, 270);
    expect(wrapped.lng).toBeGreaterThanOrEqual(-180);
    expect(wrapped.lng).toBeLessThanOrEqual(180);
  });
});
