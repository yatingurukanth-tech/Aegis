import type { LatLng, Polygon } from '@aegis/core';

const EARTH_RADIUS_M = 6_371_000;

export function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function haversineM(a: LatLng, b: LatLng): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);

  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function encodePolyline(points: readonly LatLng[]): string {
  let lastLat = 0;
  let lastLng = 0;
  let out = '';

  const encodeValue = (v: number): void => {
    let n = v < 0 ? ~(v << 1) : v << 1;
    while (n >= 0x20) {
      out += String.fromCharCode((0x20 | (n & 0x1f)) + 63);
      n >>= 5;
    }
    out += String.fromCharCode(n + 63);
  };

  for (const pt of points) {
    const lat = Math.round(pt.lat * 1e5);
    const lng = Math.round(pt.lng * 1e5);
    encodeValue(lat - lastLat);
    encodeValue(lng - lastLng);
    lastLat = lat;
    lastLng = lng;
  }

  return out;
}

export function decodePolyline(encoded: string): LatLng[] {
  const points: LatLng[] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;

  while (index < encoded.length) {
    let shift = 0;
    let result = 0;
    let b: number;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20 && index < encoded.length);
    const dLat = (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
    lat += dLat;

    shift = 0;
    result = 0;
    do {
      if (index >= encoded.length) break;
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20 && index < encoded.length);
    const dLng = (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
    lng += dLng;

    points.push({ lat: lat / 1e5, lng: lng / 1e5 });
  }

  return points;
}

export function pointInPolygon(point: LatLng, polygon: Polygon): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const pi = polygon[i];
    const pj = polygon[j];
    if (!pi || !pj) continue;
    const intersect =
      pi.lat > point.lat !== pj.lat > point.lat &&
      point.lng < ((pj.lng - pi.lng) * (point.lat - pi.lat)) / (pj.lat - pi.lat + 1e-12) + pi.lng;
    if (intersect) inside = !inside;
  }
  return inside;
}

function orientation(a: LatLng, b: LatLng, c: LatLng): number {
  const val = (b.lat - a.lat) * (c.lng - b.lng) - (b.lng - a.lng) * (c.lat - b.lat);
  if (Math.abs(val) < 1e-12) return 0;
  return val > 0 ? 1 : 2;
}

function onSegment(a: LatLng, b: LatLng, c: LatLng): boolean {
  return (
    b.lng <= Math.max(a.lng, c.lng) + 1e-12 &&
    b.lng >= Math.min(a.lng, c.lng) - 1e-12 &&
    b.lat <= Math.max(a.lat, c.lat) + 1e-12 &&
    b.lat >= Math.min(a.lat, c.lat) - 1e-12
  );
}

export function segmentsIntersect(a1: LatLng, a2: LatLng, b1: LatLng, b2: LatLng): boolean {
  const o1 = orientation(a1, a2, b1);
  const o2 = orientation(a1, a2, b2);
  const o3 = orientation(b1, b2, a1);
  const o4 = orientation(b1, b2, a2);

  if (o1 !== o2 && o3 !== o4) return true;
  if (o1 === 0 && onSegment(a1, b1, a2)) return true;
  if (o2 === 0 && onSegment(a1, b2, a2)) return true;
  if (o3 === 0 && onSegment(b1, a1, b2)) return true;
  if (o4 === 0 && onSegment(b1, a2, b2)) return true;
  return false;
}

export function polylineIntersectsPolygon(points: readonly LatLng[], polygon: Polygon): boolean {
  if (points.length === 0 || polygon.length < 3) return false;
  for (const pt of points) {
    if (pointInPolygon(pt, polygon)) return true;
  }
  for (let i = 0; i < points.length - 1; i += 1) {
    const a1 = points[i];
    const a2 = points[i + 1];
    if (!a1 || !a2) continue;
    for (let j = 0; j < polygon.length; j += 1) {
      const b1 = polygon[j];
      const b2 = polygon[(j + 1) % polygon.length];
      if (!b1 || !b2) continue;
      if (segmentsIntersect(a1, a2, b1, b2)) return true;
    }
  }
  return false;
}

export function polygonCentroid(polygon: Polygon): LatLng {
  let latSum = 0;
  let lngSum = 0;
  for (const pt of polygon) {
    latSum += pt.lat;
    lngSum += pt.lng;
  }
  return {
    lat: latSum / polygon.length,
    lng: lngSum / polygon.length,
  };
}

export function computePerpendicularBypassWaypoints(
  from: LatLng,
  to: LatLng,
  hazardCenter: LatLng,
  offsetDeg = 0.028,
): [LatLng, LatLng] {
  const dLat = to.lat - from.lat;
  const dLng = to.lng - from.lng;
  const len = Math.hypot(dLat, dLng) || 1;
  const perpLat = -dLng / len;
  const perpLng = dLat / len;

  return [
    {
      lat: Number((hazardCenter.lat + perpLat * offsetDeg).toFixed(5)),
      lng: Number((hazardCenter.lng + perpLng * offsetDeg).toFixed(5)),
    },
    {
      lat: Number((hazardCenter.lat - perpLat * offsetDeg).toFixed(5)),
      lng: Number((hazardCenter.lng - perpLng * offsetDeg).toFixed(5)),
    },
  ];
}
