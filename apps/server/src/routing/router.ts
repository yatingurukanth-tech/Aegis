import { readFileSync } from 'node:fs';
import { z } from 'zod';
import {
  type Hazard,
  type LatLng,
  type RoutePlan,
  type RouteSource,
  type RouteVariant,
} from '@aegis/core';
import { BudgetGovernor } from '../budget/index.js';
import { CircuitBreaker, ProviderError, fetchJson, resolveDataFilePath } from '../infra/index.js';
import {
  computePerpendicularBypassWaypoints,
  decodePolyline,
  encodePolyline,
  haversineM,
  polygonCentroid,
  polylineIntersectsPolygon,
} from './geo-helpers.js';

export const ROUTE_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
export const GOOGLE_ROUTES_URL =
  'https://routes.googleapis.com/directions/v2:computeRoutes' as const;
export const OSRM_BASE_URL = 'https://router.project-osrm.org/route/v1/driving' as const;

const BakedRouteEntrySchema = z.object({
  fromId: z.string().min(1),
  toId: z.string().min(1),
  variant: z.enum(['baseline', 'detour']).default('baseline'),
  polyline: z.string().min(1),
  distanceM: z.number().finite().nonnegative(),
  durationS: z.number().finite().nonnegative(),
});

const BakedRoutesFileSchema = z.object({
  routes: z.array(BakedRouteEntrySchema),
});

export type BakedRouteEntry = z.infer<typeof BakedRouteEntrySchema>;

const GoogleRoutesResponseSchema = z.object({
  routes: z
    .array(
      z.object({
        distanceMeters: z.number().finite().nonnegative().optional(),
        duration: z.string().optional(),
        polyline: z.object({
          encodedPolyline: z.string().min(1),
        }),
        routeLabels: z.array(z.string()).optional(),
      }),
    )
    .optional(),
});

const OsrmResponseSchema = z.object({
  code: z.string(),
  routes: z
    .array(
      z.object({
        distance: z.number().finite().nonnegative(),
        duration: z.number().finite().nonnegative(),
        geometry: z.string().min(1),
      }),
    )
    .optional(),
});

export type RoutingProviderMode = 'auto' | 'google' | 'osrm' | 'baked';

export interface RouteEndpoint {
  id: string;
  loc: LatLng;
}

export interface RouteCandidate {
  polyline: string;
  distanceM: number;
  durationS: number;
  source: RouteSource;
}

export interface RoutingServiceOptions {
  providerMode?: RoutingProviderMode;
  mapsApiKey?: string;
  bakedRoutesPath?: string;
  bakedRoutes?: readonly BakedRouteEntry[];
  budget?: BudgetGovernor;
  cacheTtlMs?: number;
  fetchFn?: typeof fetch;
  now?: () => number;
  googleBreaker?: CircuitBreaker;
  osrmBreaker?: CircuitBreaker;
}

export type SafeRouteResult =
  | {
      ok: true;
      route: RoutePlan;
      candidatesChecked: number;
    }
  | {
      ok: false;
      reason: 'NO_SAFE_ROUTE';
      candidatesChecked: number;
      hazardsHit: string[];
    };

interface RouteCacheEntry {
  candidates: RouteCandidate[];
  fetchedAtMs: number;
}

function parseGoogleDurationSeconds(durationStr: string | undefined): number {
  if (!durationStr) return 0;
  const trimmed = durationStr.endsWith('s') ? durationStr.slice(0, -1) : durationStr;
  const parsed = Number.parseFloat(trimmed);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed) : 0;
}

function endpointKey(ep: RouteEndpoint): string {
  return `${ep.id}@${ep.loc.lat.toFixed(4)},${ep.loc.lng.toFixed(4)}`;
}

export function loadBakedRoutesFromDisk(filePath: string): BakedRouteEntry[] {
  try {
    const raw = readFileSync(filePath, 'utf8');
    const parsed = BakedRoutesFileSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) {
      return [];
    }
    return parsed.data.routes;
  } catch {
    return [];
  }
}

export class RoutingService {
  private readonly providerMode: RoutingProviderMode;
  private readonly mapsApiKey: string | undefined;
  private readonly budget: BudgetGovernor | undefined;
  private readonly cacheTtlMs: number;
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;
  private readonly googleBreaker: CircuitBreaker;
  private readonly osrmBreaker: CircuitBreaker;
  private readonly bakedMap = new Map<string, BakedRouteEntry[]>();
  private readonly cache = new Map<string, RouteCacheEntry>();

  constructor(options: RoutingServiceOptions = {}) {
    this.providerMode = options.providerMode ?? 'auto';
    this.mapsApiKey = options.mapsApiKey;
    this.budget = options.budget;
    this.cacheTtlMs = options.cacheTtlMs ?? ROUTE_CACHE_TTL_MS;
    this.fetchFn = options.fetchFn ?? fetch;
    this.now = options.now ?? (() => Date.now());
    this.googleBreaker =
      options.googleBreaker ??
      new CircuitBreaker({
        name: 'google-routes',
        failureThreshold: 3,
        cooldownMs: 60_000,
        now: this.now,
      });
    this.osrmBreaker =
      options.osrmBreaker ??
      new CircuitBreaker({ name: 'osrm', failureThreshold: 3, cooldownMs: 60_000, now: this.now });

    const bakedPath = options.bakedRoutesPath ?? resolveDataFilePath('baked-routes.json');
    const entries = options.bakedRoutes ?? loadBakedRoutesFromDisk(bakedPath);
    for (const entry of entries) {
      const key = `${entry.fromId}->${entry.toId}:${entry.variant}`;
      const existing = this.bakedMap.get(key) ?? [];
      existing.push(entry);
      this.bakedMap.set(key, existing);
    }
  }

  async getCandidates(
    from: RouteEndpoint,
    to: RouteEndpoint,
    opts?: { variant?: RouteVariant; waypoint?: LatLng },
  ): Promise<RouteCandidate[]> {
    const variant: RouteVariant = opts?.variant ?? 'baseline';
    const waypoint = opts?.waypoint;

    // 1. Baked routes (zero API calls) when no custom intermediate waypoint is requested
    if (!waypoint) {
      const baked = this.bakedMap.get(`${from.id}->${to.id}:${variant}`);
      if (baked && baked.length > 0) {
        return baked.map((entry) => ({
          polyline: entry.polyline,
          distanceM: entry.distanceM,
          durationS: entry.durationS,
          source: 'baked' as const,
        }));
      }
    }

    // 2. 6-hour in-memory LRU cache
    const wpKey = waypoint ? `:${waypoint.lat.toFixed(4)},${waypoint.lng.toFixed(4)}` : '';
    const cacheKey = `${this.providerMode}:${endpointKey(from)}->${endpointKey(to)}:${variant}${wpKey}`;
    const cached = this.cache.get(cacheKey);
    if (cached) {
      if (this.now() - cached.fetchedAtMs < this.cacheTtlMs) {
        this.cache.delete(cacheKey);
        this.cache.set(cacheKey, cached);
        return cached.candidates;
      }
      this.cache.delete(cacheKey);
    }

    const candidates: RouteCandidate[] = [];

    // 3. Google Routes API v2
    const canTryGoogle =
      (this.providerMode === 'auto' || this.providerMode === 'google') &&
      Boolean(this.mapsApiKey) &&
      (this.budget === undefined || this.budget.canSpend('maps_calls').allowed);

    if (canTryGoogle) {
      try {
        const googleRoutes = await this.fetchGoogleRoutes(from.loc, to.loc, waypoint);
        if (googleRoutes.length > 0) {
          candidates.push(...googleRoutes);
        }
      } catch {
        // Fall through to OSRM / fallback
      }
    }

    // 4. OSRM fallback
    const canTryOsrm =
      candidates.length === 0 && (this.providerMode === 'auto' || this.providerMode === 'osrm');

    if (canTryOsrm) {
      try {
        const osrmRoutes = await this.fetchOsrmRoutes(from.loc, to.loc, waypoint);
        if (osrmRoutes.length > 0) {
          candidates.push(...osrmRoutes);
        }
      } catch {
        // Fall through to deterministic baseline
      }
    }

    // 5. Deterministic fallback polyline (never fails)
    if (candidates.length === 0) {
      candidates.push(this.buildFallbackCandidate(from.loc, to.loc, waypoint));
    }

    if (this.cache.size >= 500) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey !== undefined) {
        this.cache.delete(oldestKey);
      }
    }
    this.cache.set(cacheKey, { candidates, fetchedAtMs: this.now() });
    return candidates;
  }

  async findSafeRoute(
    from: RouteEndpoint,
    to: RouteEndpoint,
    hazards: readonly Hazard[],
    opts?: { vehicleId?: string },
  ): Promise<SafeRouteResult> {
    let candidatesChecked = 0;
    const allHazardsHit = new Set<string>();

    const evaluate = (
      candidate: RouteCandidate,
      variant: RouteVariant,
      reason?: string,
    ): { safe: boolean; plan: RoutePlan } => {
      candidatesChecked += 1;
      const points = decodePolyline(candidate.polyline);
      const hitIds: string[] = [];
      for (const hazard of hazards) {
        if (polylineIntersectsPolygon(points, hazard.polygon)) {
          hitIds.push(hazard.id);
          allHazardsHit.add(hazard.id);
        }
      }
      return {
        safe: hitIds.length === 0,
        plan: {
          id: `rt_${from.id}_${to.id}_${variant}_${String(candidatesChecked)}`,
          ...(opts?.vehicleId ? { vehicleId: opts.vehicleId } : {}),
          fromId: from.id,
          toId: to.id,
          polyline: candidate.polyline,
          distanceM: candidate.distanceM,
          durationS: candidate.durationS,
          variant,
          source: candidate.source,
          hazardsHit: hitIds,
          ...(reason ? { reason } : {}),
        },
      };
    };

    const baselineCandidates = await this.getCandidates(from, to, { variant: 'baseline' });
    let firstBlockedHazard: Hazard | undefined;

    for (const candidate of baselineCandidates) {
      const { safe, plan } = evaluate(candidate, 'baseline');
      if (safe) {
        return { ok: true, route: plan, candidatesChecked };
      }
      if (!firstBlockedHazard && plan.hazardsHit[0]) {
        firstBlockedHazard = hazards.find((h) => h.id === plan.hazardsHit[0]);
      }
    }

    // Try up to 2 perpendicular bypass waypoints around the blocking hazard
    if (firstBlockedHazard) {
      const center = polygonCentroid(firstBlockedHazard.polygon);
      const bypassWaypoints = computePerpendicularBypassWaypoints(from.loc, to.loc, center);

      for (const wp of bypassWaypoints.slice(0, 2)) {
        const detourCandidates = await this.getCandidates(from, to, {
          variant: 'detour',
          waypoint: wp,
        });
        for (const candidate of detourCandidates) {
          const { safe, plan } = evaluate(
            candidate,
            'detour',
            `Perpendicular bypass around ${firstBlockedHazard.zoneId}`,
          );
          if (safe) {
            return { ok: true, route: plan, candidatesChecked };
          }
        }
      }
    }

    return {
      ok: false,
      reason: 'NO_SAFE_ROUTE',
      candidatesChecked,
      hazardsHit: Array.from(allHazardsHit),
    };
  }

  private async fetchGoogleRoutes(
    from: LatLng,
    to: LatLng,
    waypoint?: LatLng,
  ): Promise<RouteCandidate[]> {
    const body: Record<string, unknown> = {
      origin: { location: { latLng: { latitude: from.lat, longitude: from.lng } } },
      destination: { location: { latLng: { latitude: to.lat, longitude: to.lng } } },
      travelMode: 'DRIVE',
      routingPreference: 'TRAFFIC_AWARE',
      computeAlternativeRoutes: !waypoint,
    };

    if (waypoint) {
      body.intermediates = [
        { location: { latLng: { latitude: waypoint.lat, longitude: waypoint.lng } } },
      ];
    }

    const apiKey = this.mapsApiKey;
    if (!apiKey) {
      throw new ProviderError('disabled', 'google-routes', 'MAPS_API_KEY is not configured');
    }

    const res = await fetchJson(GOOGLE_ROUTES_URL, {
      provider: 'google-routes',
      method: 'POST',
      headers: {
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask':
          'routes.duration,routes.distanceMeters,routes.polyline.encodedPolyline,routes.routeLabels',
      },
      json: body,
      timeoutMs: 4_000,
      retries: 1,
      schema: GoogleRoutesResponseSchema,
      breaker: this.googleBreaker,
      fetchFn: this.fetchFn,
      now: this.now,
    });

    this.budget?.record('maps_calls');

    const routes = res.data.routes ?? [];
    if (routes.length === 0) {
      throw new ProviderError('schema', 'google-routes', 'Google Routes returned zero routes');
    }

    return routes.map((r) => ({
      polyline: r.polyline.encodedPolyline,
      distanceM: Math.round(r.distanceMeters ?? haversineM(from, to) * 1.25),
      durationS: parseGoogleDurationSeconds(r.duration),
      source: 'google' as const,
    }));
  }

  private async fetchOsrmRoutes(
    from: LatLng,
    to: LatLng,
    waypoint?: LatLng,
  ): Promise<RouteCandidate[]> {
    const coords = waypoint
      ? `${String(from.lng)},${String(from.lat)};${String(waypoint.lng)},${String(waypoint.lat)};${String(to.lng)},${String(to.lat)}`
      : `${String(from.lng)},${String(from.lat)};${String(to.lng)},${String(to.lat)}`;
    const url = `${OSRM_BASE_URL}/${coords}?alternatives=${waypoint ? 'false' : 'true'}&overview=full&geometries=polyline`;

    const res = await fetchJson(url, {
      provider: 'osrm',
      timeoutMs: 4_000,
      retries: 1,
      schema: OsrmResponseSchema,
      breaker: this.osrmBreaker,
      fetchFn: this.fetchFn,
      now: this.now,
    });

    const routes = res.data.routes ?? [];
    if (res.data.code !== 'Ok' || routes.length === 0) {
      throw new ProviderError('schema', 'osrm', `OSRM returned code=${res.data.code}`);
    }

    return routes.map((r) => ({
      polyline: r.geometry,
      distanceM: Math.round(r.distance),
      durationS: Math.round(r.duration),
      source: 'osrm' as const,
    }));
  }

  private buildFallbackCandidate(from: LatLng, to: LatLng, waypoint?: LatLng): RouteCandidate {
    const points = waypoint ? [from, waypoint, to] : [from, to];
    let distanceM = 0;
    for (let i = 0; i < points.length - 1; i += 1) {
      const p1 = points[i];
      const p2 = points[i + 1];
      if (p1 && p2) {
        distanceM += haversineM(p1, p2);
      }
    }
    // Apply 1.25x urban road winding factor and 30 km/h (8.33 m/s) emergency convoy speed
    const roadDistanceM = Math.round(distanceM * 1.25);
    const durationS = Math.max(60, Math.round(roadDistanceM / 8.333));
    return {
      polyline: encodePolyline(points),
      distanceM: roadDistanceM,
      durationS,
      source: 'fallback',
    };
  }
}
