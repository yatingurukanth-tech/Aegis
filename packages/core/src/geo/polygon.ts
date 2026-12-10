import type { LatLng } from '../schemas/geo.js';
import { bearingDeg, destinationPoint, haversineM } from './distance.js';

const EPSILON = 1e-12;

function orientation(p: LatLng, q: LatLng, r: LatLng): number {
  const val = (q.lng - p.lng) * (r.lat - q.lat) - (q.lat - p.lat) * (r.lng - q.lng);
  if (Math.abs(val) <= EPSILON) {
    return 0;
  }
  return val > 0 ? 1 : 2;
}

function onSegment(p: LatLng, q: LatLng, r: LatLng): boolean {
  return (
    q.lng <= Math.max(p.lng, r.lng) + EPSILON &&
    q.lng >= Math.min(p.lng, r.lng) - EPSILON &&
    q.lat <= Math.max(p.lat, r.lat) + EPSILON &&
    q.lat >= Math.min(p.lat, r.lat) - EPSILON
  );
}

/**
 * Ray-casting point-in-polygon check (inclusive of boundary edges).
 */
export function pointInPolygon(point: LatLng, polygon: readonly LatLng[]): boolean {
  if (polygon.length < 3) {
    return false;
  }

  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const pi = polygon[i];
    const pj = polygon[j];
    if (pi === undefined || pj === undefined) {
      continue;
    }

    if (orientation(pj, point, pi) === 0 && onSegment(pj, point, pi)) {
      return true;
    }

    const intersect =
      pi.lat > point.lat !== pj.lat > point.lat &&
      point.lng <
        ((pj.lng - pi.lng) * (point.lat - pi.lat)) / (pj.lat - pi.lat + 0) + pi.lng;
    if (intersect) {
      inside = !inside;
    }
  }

  return inside;
}

/**
 * Checks whether closed line segments `(a1, a2)` and `(b1, b2)` intersect.
 */
export function segmentsIntersect(
  a1: LatLng,
  a2: LatLng,
  b1: LatLng,
  b2: LatLng,
): boolean {
  const o1 = orientation(a1, a2, b1);
  const o2 = orientation(a1, a2, b2);
  const o3 = orientation(b1, b2, a1);
  const o4 = orientation(b1, b2, a2);

  if (o1 !== o2 && o3 !== o4) {
    return true;
  }
  if (o1 === 0 && onSegment(a1, b1, a2)) return true;
  if (o2 === 0 && onSegment(a1, b2, a2)) return true;
  if (o3 === 0 && onSegment(b1, a1, b2)) return true;
  if (o4 === 0 && onSegment(b1, a2, b2)) return true;
  return false;
}

/**
 * Checks whether a polyline enters or crosses a polygon (vertex inside or any edge intersection).
 */
export function polylineIntersectsPolygon(
  polyline: readonly LatLng[],
  polygon: readonly LatLng[],
): boolean {
  if (polyline.length === 0 || polygon.length < 3) {
    return false;
  }

  for (const pt of polyline) {
    if (pointInPolygon(pt, polygon)) {
      return true;
    }
  }

  for (let i = 0; i < polyline.length - 1; i += 1) {
    const a1 = polyline[i];
    const a2 = polyline[i + 1];
    if (a1 === undefined || a2 === undefined) {
      continue;
    }

    for (let j = 0; j < polygon.length; j += 1) {
      const b1 = polygon[j];
      const b2 = polygon[(j + 1) % polygon.length];
      if (b1 === undefined || b2 === undefined) {
        continue;
      }
      if (segmentsIntersect(a1, a2, b1, b2)) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Approximates a circle as a closed-loop-ready polygon ring of `sides` vertices.
 */
export function circleToPolygon(center: LatLng, radiusM: number, sides = 12): LatLng[] {
  const count = Math.max(3, Math.floor(sides));
  const ring: LatLng[] = [];

  for (let i = 0; i < count; i += 1) {
    const angle = (360 * i) / count;
    const pt = destinationPoint(center, radiusM, angle);
    ring.push({
      lat: Number(pt.lat.toFixed(6)),
      lng: Number(pt.lng.toFixed(6)),
    });
  }

  return ring;
}

/**
 * Radially inflates (or deflates) a polygon around its centroid by `deltaM` meters.
 */
export function inflatePolygon(polygon: readonly LatLng[], deltaM: number): LatLng[] {
  if (polygon.length < 3 || deltaM === 0) {
    return polygon.map((p) => ({ lat: p.lat, lng: p.lng }));
  }

  let latSum = 0;
  let lngSum = 0;
  for (const pt of polygon) {
    latSum += pt.lat;
    lngSum += pt.lng;
  }
  const centroid: LatLng = {
    lat: latSum / polygon.length,
    lng: lngSum / polygon.length,
  };

  return polygon.map((pt) => {
    const dist = haversineM(centroid, pt);
    const brng = bearingDeg(centroid, pt);
    const nextDist = Math.max(1, dist + deltaM);
    const moved = destinationPoint(centroid, nextDist, brng);
    return {
      lat: Number(moved.lat.toFixed(6)),
      lng: Number(moved.lng.toFixed(6)),
    };
  });
}
