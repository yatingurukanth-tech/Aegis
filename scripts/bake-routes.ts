import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { LatLng } from '@aegis/core';
import { encodePolyline, haversineM } from '../apps/server/src/routing/geo-helpers.js';

interface Endpoint {
  id: string;
  loc: LatLng;
}

// Seeded Hyderabad depots & camps (matches data/{depots,camps}.json)
const DEFAULT_DEPOTS: Endpoint[] = [
  { id: 'dep-central-bolarum', loc: { lat: 17.47, lng: 78.51 } },
  { id: 'dep-west-patancheru', loc: { lat: 17.52, lng: 78.26 } },
  { id: 'dep-east-uppal', loc: { lat: 17.405, lng: 78.56 } },
];

const DEFAULT_CAMPS: Endpoint[] = [
  { id: 'camp-old-city', loc: { lat: 17.35, lng: 78.47 } },
  { id: 'camp-mehdipatnam', loc: { lat: 17.395, lng: 78.43 } },
  { id: 'camp-kukatpally', loc: { lat: 17.49, lng: 78.4 } },
  { id: 'camp-lb-nagar', loc: { lat: 17.345, lng: 78.55 } },
  { id: 'camp-begumpet', loc: { lat: 17.445, lng: 78.465 } },
  { id: 'camp-amberpet', loc: { lat: 17.392, lng: 78.518 } },
];

function loadEndpoints(filePath: string, fallback: Endpoint[]): Endpoint[] {
  if (!existsSync(filePath)) return fallback;
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as Array<{ id: string; loc: LatLng }>;
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function buildBaselineRoute(from: Endpoint, to: Endpoint) {
  const midLat = (from.loc.lat + to.loc.lat) / 2;
  const midLng = (from.loc.lng + to.loc.lng) / 2;
  const points: LatLng[] = [
    from.loc,
    { lat: Number(midLat.toFixed(5)), lng: Number(midLng.toFixed(5)) },
    to.loc,
  ];
  const straightM = haversineM(from.loc, to.loc);
  const distanceM = Math.round(straightM * 1.25);
  const durationS = Math.max(60, Math.round(distanceM / 8.333));

  return {
    fromId: from.id,
    toId: to.id,
    variant: 'baseline' as const,
    polyline: encodePolyline(points),
    distanceM,
    durationS,
  };
}

function main(): void {
  const root = process.cwd();
  const depots = loadEndpoints(resolve(root, 'data/depots.json'), DEFAULT_DEPOTS);
  const camps = loadEndpoints(resolve(root, 'data/camps.json'), DEFAULT_CAMPS);

  const routes = [];
  for (const depot of depots) {
    for (const camp of camps) {
      routes.push(buildBaselineRoute(depot, camp));
    }
  }

  const outPath = resolve(root, 'data/baked-routes.json');
  const payload = {
    generatedAt: new Date().toISOString(),
    illustrative: true,
    routes,
  };
  writeFileSync(outPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  process.stdout.write(`Wrote ${String(routes.length)} baked routes to ${outPath}\n`);
}

main();
