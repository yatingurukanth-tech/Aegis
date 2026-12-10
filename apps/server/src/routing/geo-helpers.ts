import {
  type LatLng,
  type Polygon,
  decodePolyline,
  encodePolyline,
  haversineM,
  pointInPolygon,
  polylineIntersectsPolygon,
  segmentsIntersect,
} from '@aegis/core';

export {
  decodePolyline,
  encodePolyline,
  haversineM,
  pointInPolygon,
  polylineIntersectsPolygon,
  segmentsIntersect,
};

export function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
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
