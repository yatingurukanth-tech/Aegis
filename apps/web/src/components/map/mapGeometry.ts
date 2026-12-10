import type { SelectedEntity } from '../../store/useSwarmStore.js';
import type { DangerLevel, LatLng, Vehicle } from '../../types/contracts.js';

export const MAP_BBOX = {
  minLat: 17.22,
  maxLat: 17.66,
  minLng: 78.23,
  maxLng: 78.72,
} as const;

export const MAP_VIEW_W = 1000;
export const MAP_VIEW_H = 760;
export const MAP_PAD = 36;

export const MUSI_RIVER_COORDS: readonly LatLng[] = [
  { lat: 17.376, lng: 78.285 },
  { lat: 17.371, lng: 78.355 },
  { lat: 17.3675, lng: 78.4255 },
  { lat: 17.369, lng: 78.47 },
  { lat: 17.3805, lng: 78.4985 },
  { lat: 17.3925, lng: 78.526 },
  { lat: 17.396, lng: 78.585 },
  { lat: 17.388, lng: 78.665 },
];

export const LAT_GRID = [17.3, 17.4, 17.5, 17.6] as const;
export const LNG_GRID = [78.3, 78.4, 78.5, 78.6, 78.7] as const;

export interface Point {
  x: number;
  y: number;
}

export interface DangerStyle {
  label: string;
  stroke: string;
  fill: string;
  dash: string | undefined;
  patternId: string | undefined;
}

export interface GoogleMapInstance {
  setCenter: (center: LatLng) => void;
  setZoom: (zoom: number) => void;
}

export interface GoogleMapOverlay {
  setMap: (map: GoogleMapInstance | null) => void;
  addListener?: (eventName: string, handler: () => void) => void;
}

export interface GoogleMapsNamespace {
  maps?: {
    Map?: new (
      el: HTMLElement,
      opts: { center: LatLng; zoom: number; mapTypeId?: string },
    ) => GoogleMapInstance;
    Polygon?: new (opts: Record<string, unknown>) => GoogleMapOverlay;
    Polyline?: new (opts: Record<string, unknown>) => GoogleMapOverlay;
    Marker?: new (opts: Record<string, unknown>) => GoogleMapOverlay;
  };
}

declare global {
  interface Window {
    google?: GoogleMapsNamespace;
  }
}

export function getGoogleNamespace(): GoogleMapsNamespace | undefined {
  return typeof window !== 'undefined' ? window.google : undefined;
}

/** Formats a verbose depot name into a concise map label (e.g., `Central Depot (Bolarum)` -> `Bolarum Hub`). */
export function formatDepotMapLabel(name: string): string {
  const parenMatch = /\(([^)]+)\)/.exec(name);
  if (parenMatch?.[1]) {
    const city = parenMatch[1].trim();
    return name.toLowerCase().includes('central') ? `${city} Hub` : city;
  }
  return name.replace(/\s+Depot$/i, '').trim();
}

/** Formats a relief camp name into a concise map label by removing redundant `Relief Camp` text. */
export function formatCampMapLabel(name: string): string {
  return name.replace(/\s+Relief Camp$/i, '').trim();
}

/** Formats a zone name into a short, readable corridor label for map badges. */
export function formatZoneMapLabel(name: string): string {
  return name
    .replace(/\s+(Causeway|Low Bridge|Bridge|Spillway|Junction|Corridor|Ring|Crossing)$/i, '')
    .trim();
}

/** Formats a vehicle ID into a compact tactical callsign (e.g., `veh-tanker-1` -> `T-1`). */
export function formatVehicleCallsign(id: string): string {
  const match = /^veh-([a-z]+)-(\d+)$/i.exec(id);
  if (!match) return id;
  const kind = match[1]?.toLowerCase() ?? '';
  const num = match[2] ?? '';
  if (kind === 'tanker') return `T-${num}`;
  if (kind === 'truck') return `K-${num}`;
  if (kind === 'medvan') return `M-${num}`;
  if (kind === 'generator' || kind === 'gen') return `G-${num}`;
  return `${kind.slice(0, 2).toUpperCase()}-${num}`;
}

export function projectLatLng(loc: LatLng): Point {
  const x =
    MAP_PAD +
    ((loc.lng - MAP_BBOX.minLng) / (MAP_BBOX.maxLng - MAP_BBOX.minLng)) *
      (MAP_VIEW_W - 2 * MAP_PAD);
  const y =
    MAP_PAD +
    ((MAP_BBOX.maxLat - loc.lat) / (MAP_BBOX.maxLat - MAP_BBOX.minLat)) *
      (MAP_VIEW_H - 2 * MAP_PAD);
  return { x, y };
}

/**
 * Fans out co-located parked vehicles cleanly around their depot marker
 * so stacked markers never overlap one another or hide the depot square.
 */
export function computeVehicleMapPoints(
  vehicles: readonly Vehicle[],
  displayLocs: Record<string, LatLng>,
): Map<string, Point> {
  const points = new Map<string, Point>();
  const parkedBuckets = new Map<string, Vehicle[]>();

  for (const v of vehicles) {
    const loc = displayLocs[v.id] ?? v.loc;
    if (v.state === 'idle' || v.state === 'loading') {
      const bucketKey = `${loc.lat.toFixed(3)},${loc.lng.toFixed(3)}`;
      const bucket = parkedBuckets.get(bucketKey) ?? [];
      bucket.push(v);
      parkedBuckets.set(bucketKey, bucket);
    } else {
      points.set(v.id, projectLatLng(loc));
    }
  }

  for (const bucket of parkedBuckets.values()) {
    const count = bucket.length;
    bucket.forEach((v, idx) => {
      const base = projectLatLng(displayLocs[v.id] ?? v.loc);
      const angle = (idx - (count - 1) / 2) * 0.85 - Math.PI / 4;
      const radius = 17;
      points.set(v.id, {
        x: base.x + Math.cos(angle) * radius,
        y: base.y + Math.sin(angle) * radius,
      });
    });
  }

  return points;
}

export function polygonToPoints(coords: readonly LatLng[]): string {
  return coords
    .map((pt) => {
      const p = projectLatLng(pt);
      return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
    })
    .join(' ');
}

export function polylineToPath(coords: readonly LatLng[]): string {
  if (coords.length === 0) return '';
  return coords
    .map((pt, idx) => {
      const p = projectLatLng(pt);
      return `${idx === 0 ? 'M' : 'L'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
    })
    .join(' ');
}

export function routeMidpoint(polyline: readonly LatLng[]): Point | null {
  if (polyline.length === 0) return null;
  const mid = polyline[Math.floor(polyline.length / 2)];
  return mid ? projectLatLng(mid) : null;
}

export function getDangerStyle(level: DangerLevel, closure: boolean): DangerStyle {
  if (level === 4) {
    return {
      label: closure ? 'L4 CLOSED' : 'L4 CRIT',
      stroke: '#f87171',
      fill: 'url(#pattern-hazard-l4)',
      dash: undefined,
      patternId: 'pattern-hazard-l4',
    };
  }
  if (level === 3) {
    return {
      label: closure ? 'L3 CLOSED' : 'L3 HIGH',
      stroke: '#fb923c',
      fill: 'url(#pattern-hazard-l3)',
      dash: '6 3',
      patternId: 'pattern-hazard-l3',
    };
  }
  if (level === 2) {
    return {
      label: closure ? 'L2 CLOSED' : 'L2 WATCH',
      stroke: '#facc15',
      fill: 'url(#pattern-hazard-l2)',
      dash: '4 4',
      patternId: 'pattern-hazard-l2',
    };
  }
  if (level === 1) {
    return {
      label: 'L1 ADV',
      stroke: '#38bdf8',
      fill: 'rgba(56, 189, 248, 0.10)',
      dash: '3 4',
      patternId: undefined,
    };
  }
  return {
    label: 'L0 OK',
    stroke: '#334155',
    fill: 'rgba(51, 65, 85, 0.08)',
    dash: '2 5',
    patternId: undefined,
  };
}

export function getVehicleBadge(type: Vehicle['type']): string {
  switch (type) {
    case 'tanker':
      return 'W';
    case 'truck':
      return 'F';
    case 'medvan':
      return 'M';
    case 'generator':
      return 'G';
  }
}

export function getVehicleColor(state: Vehicle['state']): string {
  switch (state) {
    case 'enroute':
      return '#38bdf8';
    case 'holding':
      return '#f87171';
    case 'delivered':
      return '#4ade80';
    case 'loading':
      return '#facc15';
    case 'returning':
      return '#a78bfa';
    case 'idle':
      return '#94a3b8';
  }
}

export function isEntitySelected(
  selected: SelectedEntity | null,
  kind: SelectedEntity['kind'],
  id: string,
): boolean {
  return selected !== null && selected.kind === kind && selected.id === id;
}
