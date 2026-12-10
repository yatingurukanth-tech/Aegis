import type { LatLng } from '../schemas/geo.js';

const EARTH_RADIUS_M = 6_371_000;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

/**
 * Computes the great-circle distance in meters between two WGS84 points using the Haversine formula.
 */
export function haversineM(a: LatLng, b: LatLng): number {
  const lat1 = a.lat * DEG_TO_RAD;
  const lat2 = b.lat * DEG_TO_RAD;
  const dLat = (b.lat - a.lat) * DEG_TO_RAD;
  const dLng = (b.lng - a.lng) * DEG_TO_RAD;

  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  const c = 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
  return EARTH_RADIUS_M * c;
}

/**
 * Computes the initial forward bearing in degrees `[0, 360)` from `a` to `b`.
 */
export function bearingDeg(a: LatLng, b: LatLng): number {
  if (a.lat === b.lat && a.lng === b.lng) {
    return 0;
  }

  const lat1 = a.lat * DEG_TO_RAD;
  const lat2 = b.lat * DEG_TO_RAD;
  const dLng = (b.lng - a.lng) * DEG_TO_RAD;

  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  const raw = Math.atan2(y, x) * RAD_TO_DEG;
  return (raw + 360) % 360;
}

/**
 * Computes a destination point given origin, distance in meters, and bearing in degrees.
 */
export function destinationPoint(origin: LatLng, distanceM: number, bearing: number): LatLng {
  if (!Number.isFinite(distanceM) || distanceM <= 0) {
    return { lat: origin.lat, lng: origin.lng };
  }

  const angDist = distanceM / EARTH_RADIUS_M;
  const brng = bearing * DEG_TO_RAD;
  const lat1 = origin.lat * DEG_TO_RAD;
  const lng1 = origin.lng * DEG_TO_RAD;

  const sinLat2 =
    Math.sin(lat1) * Math.cos(angDist) + Math.cos(lat1) * Math.sin(angDist) * Math.cos(brng);
  const lat2 = Math.asin(Math.max(-1, Math.min(1, sinLat2)));
  const y = Math.sin(brng) * Math.sin(angDist) * Math.cos(lat1);
  const x = Math.cos(angDist) - Math.sin(lat1) * Math.sin(lat2);
  const lng2 = lng1 + Math.atan2(y, x);
  const rawLngDeg = lng2 * RAD_TO_DEG;

  return {
    lat: lat2 * RAD_TO_DEG,
    lng: ((((rawLngDeg + 180) % 360) + 360) % 360) - 180,
  };
}
