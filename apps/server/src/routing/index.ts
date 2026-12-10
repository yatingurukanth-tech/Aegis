export {
  computePerpendicularBypassWaypoints,
  decodePolyline,
  encodePolyline,
  haversineM,
  pointInPolygon,
  polygonCentroid,
  polylineIntersectsPolygon,
  segmentsIntersect,
} from './geo-helpers.js';

export {
  GOOGLE_ROUTES_URL,
  OSRM_BASE_URL,
  ROUTE_CACHE_TTL_MS,
  RoutingService,
  loadBakedRoutesFromDisk,
  type BakedRouteEntry,
  type RouteCandidate,
  type RouteEndpoint,
  type RoutingProviderMode,
  type RoutingServiceOptions,
  type SafeRouteResult,
} from './router.js';
