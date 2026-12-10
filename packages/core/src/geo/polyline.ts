import type { LatLng } from '../schemas/geo.js';
import { bearingDeg, haversineM } from './distance.js';

function encodeSignedValue(num: number): string {
  const scaled = Math.round(num * 1e5);
  let sgnNum = scaled << 1;
  if (scaled < 0) {
    sgnNum = ~sgnNum;
  }

  let encoded = '';
  while (sgnNum >= 0x20) {
    encoded += String.fromCharCode((0x20 | (sgnNum & 0x1f)) + 63);
    sgnNum >>= 5;
  }
  encoded += String.fromCharCode(sgnNum + 63);
  return encoded;
}

/**
 * Encodes an array of LatLng points using Google's Encoded Polyline Algorithm (1e5 precision).
 */
export function encodePolyline(points: readonly LatLng[]): string {
  let lastLat = 0;
  let lastLng = 0;
  let result = '';

  for (const pt of points) {
    const lat = Math.round(pt.lat * 1e5) / 1e5;
    const lng = Math.round(pt.lng * 1e5) / 1e5;
    result += encodeSignedValue(lat - lastLat);
    result += encodeSignedValue(lng - lastLng);
    lastLat = lat;
    lastLng = lng;
  }

  return result;
}

/**
 * Decodes a Google Encoded Polyline string (1e5 precision) into LatLng points.
 */
export function decodePolyline(encoded: string): LatLng[] {
  const points: LatLng[] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;

  while (index < encoded.length) {
    let shift = 0;
    let result = 0;
    let byte = 0;

    do {
      byte = encoded.charCodeAt(index) - 63;
      index += 1;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);

    const dLat = (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
    lat += dLat;

    shift = 0;
    result = 0;

    do {
      if (index >= encoded.length) break;
      byte = encoded.charCodeAt(index) - 63;
      index += 1;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);

    const dLng = (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
    lng += dLng;

    points.push({
      lat: Number((lat * 1e-5).toFixed(5)),
      lng: Number((lng * 1e-5).toFixed(5)),
    });
  }

  return points;
}

/**
 * Computes total polyline length in meters.
 */
export function polylineLengthM(points: readonly LatLng[]): number {
  let total = 0;
  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i];
    const b = points[i + 1];
    if (a !== undefined && b !== undefined) {
      total += haversineM(a, b);
    }
  }
  return total;
}

export interface InterpolatedPoint {
  point: LatLng;
  heading: number;
  done: boolean;
  clampedM: number;
}

/**
 * Interpolates a position along a polyline at `distanceM` meters from the start.
 */
export function interpolateAlong(points: readonly LatLng[], distanceM: number): InterpolatedPoint {
  const first = points[0];
  if (first === undefined) {
    return {
      point: { lat: 0, lng: 0 },
      heading: 0,
      done: true,
      clampedM: 0,
    };
  }

  if (points.length === 1) {
    return {
      point: { lat: first.lat, lng: first.lng },
      heading: 0,
      done: true,
      clampedM: 0,
    };
  }

  const targetM = Math.max(0, distanceM);
  let traversed = 0;

  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i];
    const b = points[i + 1];
    if (a === undefined || b === undefined) {
      continue;
    }

    const segLen = haversineM(a, b);
    const heading = bearingDeg(a, b);

    if (traversed + segLen > targetM) {
      const ratio = segLen <= 0 ? 0 : (targetM - traversed) / segLen;
      return {
        point: {
          lat: a.lat + (b.lat - a.lat) * ratio,
          lng: a.lng + (b.lng - a.lng) * ratio,
        },
        heading,
        done: false,
        clampedM: targetM,
      };
    }

    traversed += segLen;
  }

  const last = points[points.length - 1] ?? first;
  const prev = points[points.length - 2] ?? first;
  return {
    point: { lat: last.lat, lng: last.lng },
    heading: bearingDeg(prev, last),
    done: true,
    clampedM: traversed,
  };
}
