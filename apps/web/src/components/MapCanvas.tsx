import { useEffect, useMemo, useRef, useState } from 'react';
import { useSwarmStore, type SelectedEntity } from '../store/useSwarmStore.js';
import type {
  Camp,
  DangerLevel,
  Depot,
  Hazard,
  LatLng,
  RoutePlan,
  Vehicle,
  Zone,
  ZoneState,
} from '../types/contracts.js';

const BBOX = {
  minLat: 17.22,
  maxLat: 17.66,
  minLng: 78.23,
  maxLng: 78.72,
} as const;

const VIEW_W = 1000;
const VIEW_H = 760;
const PAD = 36;

const MUSI_RIVER_COORDS: readonly LatLng[] = [
  { lat: 17.376, lng: 78.285 },
  { lat: 17.371, lng: 78.355 },
  { lat: 17.3675, lng: 78.4255 },
  { lat: 17.369, lng: 78.47 },
  { lat: 17.3805, lng: 78.4985 },
  { lat: 17.3925, lng: 78.526 },
  { lat: 17.396, lng: 78.585 },
  { lat: 17.388, lng: 78.665 },
];

const LAT_GRID = [17.3, 17.4, 17.5, 17.6] as const;
const LNG_GRID = [78.3, 78.4, 78.5, 78.6, 78.7] as const;

interface Point {
  x: number;
  y: number;
}

function projectLatLng(loc: LatLng): Point {
  const x =
    PAD + ((loc.lng - BBOX.minLng) / (BBOX.maxLng - BBOX.minLng)) * (VIEW_W - 2 * PAD);
  const y =
    PAD + ((BBOX.maxLat - loc.lat) / (BBOX.maxLat - BBOX.minLat)) * (VIEW_H - 2 * PAD);
  return { x, y };
}

function polygonToPoints(coords: readonly LatLng[]): string {
  return coords
    .map((pt) => {
      const p = projectLatLng(pt);
      return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
    })
    .join(' ');
}

function polylineToPath(coords: readonly LatLng[]): string {
  if (coords.length === 0) return '';
  return coords
    .map((pt, idx) => {
      const p = projectLatLng(pt);
      return `${idx === 0 ? 'M' : 'L'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
    })
    .join(' ');
}

function prefersReducedMotion(): boolean {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

interface DangerStyle {
  label: string;
  stroke: string;
  fill: string;
  dash: string | undefined;
  patternId: string | undefined;
}

function getDangerStyle(level: DangerLevel, closure: boolean): DangerStyle {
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
      fill: 'rgba(56, 189, 248, 0.14)',
      dash: '3 4',
      patternId: undefined,
    };
  }
  return {
    label: 'L0 OK',
    stroke: '#435574',
    fill: 'rgba(67, 85, 116, 0.14)',
    dash: '2 4',
    patternId: undefined,
  };
}

function getVehicleBadge(type: Vehicle['type']): string {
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

function getVehicleColor(state: Vehicle['state']): string {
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
      return '#9aa8bf';
  }
}

interface VehicleInterpEntry {
  from: LatLng;
  to: LatLng;
  current: LatLng;
  startMs: number;
  durationMs: number;
}

interface GoogleMapInstance {
  setCenter: (center: LatLng) => void;
  setZoom: (zoom: number) => void;
}

interface GoogleMapsNamespace {
  maps?: {
    Map?: new (
      el: HTMLElement,
      opts: { center: LatLng; zoom: number; mapTypeId?: string },
    ) => GoogleMapInstance;
  };
}

function getGoogleNamespace(): GoogleMapsNamespace | undefined {
  return (window as unknown as { google?: GoogleMapsNamespace }).google;
}

function isEntitySelected(
  selected: SelectedEntity | null,
  kind: SelectedEntity['kind'],
  id: string,
): boolean {
  return selected !== null && selected.kind === kind && selected.id === id;
}

function routeMidpoint(polyline: readonly LatLng[]): Point | null {
  if (polyline.length === 0) return null;
  const mid = polyline[Math.floor(polyline.length / 2)];
  return mid ? projectLatLng(mid) : null;
}

export function MapCanvas() {
  const snapshot = useSwarmStore((s) => s.snapshot);
  const config = useSwarmStore((s) => s.config);
  const selectedEntity = useSwarmStore((s) => s.selectedEntity);
  const selectEntity = useSwarmStore((s) => s.selectEntity);

  const gmapContainerRef = useRef<HTMLDivElement | null>(null);
  const gmapInstanceRef = useRef<GoogleMapInstance | null>(null);
  const [gmapsState, setGmapsState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');

  const shouldUseGoogleMaps =
    Boolean(config.mapsKey) && config.mapProvider !== 'leaflet' && gmapsState !== 'error';

  useEffect(() => {
    const mapsKey = config.mapsKey;
    if (!mapsKey || config.mapProvider === 'leaflet') {
      setGmapsState('idle');
      return;
    }

    let cancelled = false;

    const initMap = (): void => {
      if (cancelled) return;
      const g = getGoogleNamespace();
      const MapCtor = g?.maps?.Map;
      const container = gmapContainerRef.current;
      if (!MapCtor || !container) {
        setGmapsState('error');
        return;
      }
      try {
        gmapInstanceRef.current = new MapCtor(container, {
          center: { lat: 17.405, lng: 78.475 },
          zoom: 11,
        });
        setGmapsState('ready');
      } catch {
        setGmapsState('error');
      }
    };

    const existingGoogle = getGoogleNamespace();
    if (existingGoogle?.maps?.Map) {
      initMap();
      return () => {
        cancelled = true;
      };
    }

    setGmapsState('loading');
    const existingScript = document.querySelector<HTMLScriptElement>(
      'script[data-aegis-gmaps="true"]',
    );
    if (existingScript) {
      const handleLoad = (): void => {
        initMap();
      };
      const handleError = (): void => {
        if (!cancelled) setGmapsState('error');
      };
      existingScript.addEventListener('load', handleLoad);
      existingScript.addEventListener('error', handleError);
      return () => {
        cancelled = true;
        existingScript.removeEventListener('load', handleLoad);
        existingScript.removeEventListener('error', handleError);
      };
    }

    const script = document.createElement('script');
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(mapsKey)}`;
    script.async = true;
    script.defer = true;
    script.dataset['aegisGmaps'] = 'true';
    script.onload = () => {
      initMap();
    };
    script.onerror = () => {
      if (!cancelled) setGmapsState('error');
    };
    document.head.appendChild(script);

    return () => {
      cancelled = true;
    };
  }, [config.mapsKey, config.mapProvider]);

  // Vehicle position interpolation via requestAnimationFrame
  const interpRef = useRef<Map<string, VehicleInterpEntry>>(new Map());
  const [displayLocs, setDisplayLocs] = useState<Record<string, LatLng>>({});

  useEffect(() => {
    const vehicles = snapshot?.vehicles ?? [];
    if (vehicles.length === 0) {
      interpRef.current.clear();
      setDisplayLocs({});
      return;
    }

    if (prefersReducedMotion()) {
      const snapped: Record<string, LatLng> = {};
      for (const v of vehicles) {
        snapped[v.id] = v.loc;
        interpRef.current.set(v.id, {
          from: v.loc,
          to: v.loc,
          current: v.loc,
          startMs: 0,
          durationMs: 0,
        });
      }
      setDisplayLocs(snapped);
      return;
    }

    const now = performance.now();
    let needsAnimation = false;
    const activeIds = new Set<string>();

    for (const v of vehicles) {
      activeIds.add(v.id);
      const prev = interpRef.current.get(v.id);
      if (!prev) {
        interpRef.current.set(v.id, {
          from: v.loc,
          to: v.loc,
          current: v.loc,
          startMs: now,
          durationMs: 0,
        });
      } else if (prev.to.lat !== v.loc.lat || prev.to.lng !== v.loc.lng) {
        interpRef.current.set(v.id, {
          from: prev.current,
          to: v.loc,
          current: prev.current,
          startMs: now,
          durationMs: 450,
        });
        needsAnimation = true;
      } else if (prev.durationMs > 0 && now - prev.startMs < prev.durationMs) {
        needsAnimation = true;
      }
    }

    for (const id of interpRef.current.keys()) {
      if (!activeIds.has(id)) {
        interpRef.current.delete(id);
      }
    }

    if (!needsAnimation) {
      const next: Record<string, LatLng> = {};
      for (const v of vehicles) {
        const entry = interpRef.current.get(v.id);
        next[v.id] = entry ? entry.current : v.loc;
      }
      setDisplayLocs(next);
      return;
    }

    let rafId = 0;
    const step = (frameTime: number): void => {
      let stillMoving = false;
      const next: Record<string, LatLng> = {};

      for (const [id, entry] of interpRef.current.entries()) {
        if (entry.durationMs <= 0) {
          next[id] = entry.to;
          continue;
        }
        const rawT = (frameTime - entry.startMs) / entry.durationMs;
        const t = Math.min(1, Math.max(0, rawT));
        const lat = entry.from.lat + (entry.to.lat - entry.from.lat) * t;
        const lng = entry.from.lng + (entry.to.lng - entry.from.lng) * t;
        const current = { lat, lng };
        entry.current = current;
        next[id] = current;
        if (t < 1) {
          stillMoving = true;
        } else {
          entry.durationMs = 0;
        }
      }

      setDisplayLocs(next);
      if (stillMoving) {
        rafId = requestAnimationFrame(step);
      }
    };

    rafId = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(rafId);
    };
  }, [snapshot?.vehicles]);

  // Zoom / pan state for the tactical vector SVG map
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<Point>({ x: 0, y: 0 });
  const dragRef = useRef<{ startX: number; startY: number; origPan: Point } | null>(null);

  const viewBox = useMemo(() => {
    const w = VIEW_W / zoom;
    const h = VIEW_H / zoom;
    const minX = Math.max(0, Math.min(VIEW_W - w, (VIEW_W - w) / 2 + pan.x));
    const minY = Math.max(0, Math.min(VIEW_H - h, (VIEW_H - h) / 2 + pan.y));
    return `${minX.toFixed(1)} ${minY.toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)}`;
  }, [zoom, pan]);

  const zones: Zone[] = snapshot?.zones ?? [];
  const zoneStates: Record<string, ZoneState> = snapshot?.zoneStates ?? {};
  const hazards: Hazard[] = snapshot?.hazards ?? [];
  const depots: Depot[] = snapshot?.depots ?? [];
  const camps: Camp[] = snapshot?.camps ?? [];
  const vehicles: Vehicle[] = snapshot?.vehicles ?? [];
  const routes: RoutePlan[] = snapshot?.routes ?? [];

  const handleEntityKeyDown = (
    e: React.KeyboardEvent<SVGGElement>,
    entity: SelectedEntity,
  ): void => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      selectEntity(entity);
    }
  };

  return (
    <section
      className="panel"
      aria-label="Hyderabad Tactical Map"
      style={{ position: 'relative', minBlockSize: '420px' }}
    >
      <header className="panel-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <h2 className="panel-title">Hyderabad Tactical Map</h2>
          <span className="badge badge-info">
            {shouldUseGoogleMaps && gmapsState === 'ready' ? 'GOOGLE MAPS' : 'VECTOR / OSM'}
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
          {!shouldUseGoogleMaps && (
            <>
              <button
                type="button"
                className="btn btn-sm"
                aria-label="Zoom in map"
                onClick={() => {
                  setZoom((z) => Math.min(3, Number((z + 0.5).toFixed(1))));
                }}
              >
                +
              </button>
              <button
                type="button"
                className="btn btn-sm"
                aria-label="Zoom out map"
                onClick={() => {
                  setZoom((z) => Math.max(1, Number((z - 0.5).toFixed(1))));
                }}
              >
                −
              </button>
              <button
                type="button"
                className="btn btn-sm"
                aria-label="Reset map view"
                onClick={() => {
                  setZoom(1);
                  setPan({ x: 0, y: 0 });
                }}
              >
                Reset
              </button>
            </>
          )}
        </div>
      </header>

      <div
        style={{
          position: 'relative',
          flex: 1,
          minBlockSize: '320px',
          backgroundColor: 'var(--bg-canvas)',
          overflow: 'hidden',
        }}
      >
        {shouldUseGoogleMaps ? (
          <div
            ref={gmapContainerRef}
            data-testid="google-map-container"
            style={{ width: '100%', height: '100%', minBlockSize: '360px' }}
          />
        ) : (
          <svg
            role="img"
            aria-label="Interactive Hyderabad flood hazard and relief logistics map"
            viewBox={viewBox}
            style={{
              width: '100%',
              height: '100%',
              minBlockSize: '360px',
              display: 'block',
              cursor: zoom > 1 ? 'grab' : 'default',
              touchAction: 'none',
            }}
            onPointerDown={(e) => {
              if (zoom <= 1) return;
              dragRef.current = { startX: e.clientX, startY: e.clientY, origPan: pan };
            }}
            onPointerMove={(e) => {
              const drag = dragRef.current;
              if (!drag) return;
              const dx = (drag.startX - e.clientX) / zoom;
              const dy = (drag.startY - e.clientY) / zoom;
              setPan({ x: drag.origPan.x + dx, y: drag.origPan.y + dy });
            }}
            onPointerUp={() => {
              dragRef.current = null;
            }}
            onPointerCancel={() => {
              dragRef.current = null;
            }}
          >
            <defs>
              <pattern
                id="pattern-hazard-l2"
                width="10"
                height="10"
                patternUnits="userSpaceOnUse"
                patternTransform="rotate(45)"
              >
                <rect width="10" height="10" fill="rgba(250, 204, 21, 0.14)" />
                <line x1="0" y1="0" x2="0" y2="10" stroke="#facc15" strokeWidth="1.5" strokeOpacity="0.45" />
              </pattern>
              <pattern
                id="pattern-hazard-l3"
                width="8"
                height="8"
                patternUnits="userSpaceOnUse"
                patternTransform="rotate(45)"
              >
                <rect width="8" height="8" fill="rgba(251, 146, 60, 0.22)" />
                <line x1="0" y1="0" x2="0" y2="8" stroke="#fb923c" strokeWidth="2" strokeOpacity="0.55" />
              </pattern>
              <pattern
                id="pattern-hazard-l4"
                width="8"
                height="8"
                patternUnits="userSpaceOnUse"
              >
                <rect width="8" height="8" fill="rgba(248, 113, 113, 0.28)" />
                <path d="M0 0 L8 8 M8 0 L0 8" stroke="#f87171" strokeWidth="1.6" strokeOpacity="0.65" />
              </pattern>
            </defs>

            {/* Tactical background */}
            <rect x={0} y={0} width={VIEW_W} height={VIEW_H} fill="#090d16" />

            {/* Coordinate Graticule */}
            <g aria-hidden="true">
              {LAT_GRID.map((lat) => {
                const p = projectLatLng({ lat, lng: BBOX.minLng });
                return (
                  <g key={`lat-${String(lat)}`}>
                    <line
                      x1={PAD}
                      y1={p.y}
                      x2={VIEW_W - PAD}
                      y2={p.y}
                      stroke="#1e293b"
                      strokeWidth={1}
                      strokeDasharray="3 5"
                    />
                    <text
                      x={8}
                      y={p.y + 4}
                      fill="#64748b"
                      fontSize={10}
                      fontFamily="var(--font-mono)"
                    >
                      {lat.toFixed(1)}°N
                    </text>
                  </g>
                );
              })}
              {LNG_GRID.map((lng) => {
                const p = projectLatLng({ lat: BBOX.minLat, lng });
                return (
                  <g key={`lng-${String(lng)}`}>
                    <line
                      x1={p.x}
                      y1={PAD}
                      x2={p.x}
                      y2={VIEW_H - PAD}
                      stroke="#1e293b"
                      strokeWidth={1}
                      strokeDasharray="3 5"
                    />
                    <text
                      x={p.x - 16}
                      y={VIEW_H - 12}
                      fill="#64748b"
                      fontSize={10}
                      fontFamily="var(--font-mono)"
                    >
                      {lng.toFixed(1)}°E
                    </text>
                  </g>
                );
              })}
            </g>

            {/* Musi River path */}
            <g aria-hidden="true">
              <path
                d={polylineToPath(MUSI_RIVER_COORDS)}
                fill="none"
                stroke="#0ea5e9"
                strokeOpacity={0.28}
                strokeWidth={14}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d={polylineToPath(MUSI_RIVER_COORDS)}
                fill="none"
                stroke="#38bdf8"
                strokeOpacity={0.6}
                strokeWidth={2}
                strokeDasharray="8 6"
                strokeLinecap="round"
              />
              <text
                x={projectLatLng({ lat: 17.3675, lng: 78.38 }).x}
                y={projectLatLng({ lat: 17.3675, lng: 78.38 }).y - 12}
                fill="#7dd3fc"
                fontSize={11}
                fontWeight={700}
                fontFamily="var(--font-mono)"
              >
                MUSI RIVER
              </text>
            </g>

            {/* Flood Zones */}
            <g>
              {zones.map((zone) => {
                const zs = zoneStates[zone.id];
                const danger: DangerLevel = zs ? zs.danger : 0;
                const closure = zs ? zs.closure : false;
                const style = getDangerStyle(danger, closure);
                const selected = isEntitySelected(selectedEntity, 'zone', zone.id);
                const centerPt = projectLatLng(zone.center);

                return (
                  <g
                    key={zone.id}
                    role="button"
                    tabIndex={0}
                    aria-label={`Zone ${zone.name}, ${style.label}`}
                    aria-pressed={selected}
                    style={{ cursor: 'pointer' }}
                    onClick={() => {
                      selectEntity({ kind: 'zone', id: zone.id });
                    }}
                    onKeyDown={(e) => {
                      handleEntityKeyDown(e, { kind: 'zone', id: zone.id });
                    }}
                  >
                    <polygon
                      points={polygonToPoints(zone.polygon)}
                      fill={style.fill}
                      stroke={selected ? '#fde047' : style.stroke}
                      strokeWidth={selected ? 3 : 1.75}
                      strokeDasharray={selected ? undefined : style.dash}
                    />
                    {(selected || danger >= 2 || zoom >= 1.35) && (
                      <>
                        <text
                          x={centerPt.x}
                          y={centerPt.y - 4}
                          textAnchor="middle"
                          fill="#f3f6fc"
                          fontSize={10}
                          fontWeight={700}
                          style={{ pointerEvents: 'none' }}
                        >
                          {zone.name}
                        </text>
                        <text
                          x={centerPt.x}
                          y={centerPt.y + 9}
                          textAnchor="middle"
                          fill={style.stroke}
                          fontSize={9}
                          fontWeight={700}
                          fontFamily="var(--font-mono)"
                          style={{ pointerEvents: 'none' }}
                        >
                          {style.label}
                        </text>
                      </>
                    )}
                  </g>
                );
              })}
            </g>

            {/* Inflated Hazard Polygons */}
            <g>
              {hazards.map((haz) => {
                const style = getDangerStyle(haz.level, true);
                const selected = isEntitySelected(selectedEntity, 'zone', haz.zoneId);
                const anchor = haz.polygon[0];
                const anchorPt = anchor ? projectLatLng(anchor) : null;
                return (
                  <g
                    key={haz.id}
                    role="button"
                    tabIndex={0}
                    aria-label={`Active Hazard at ${haz.zoneId}, level ${String(haz.level)}`}
                    aria-pressed={selected}
                    style={{ cursor: 'pointer' }}
                    onClick={() => {
                      selectEntity({ kind: 'zone', id: haz.zoneId });
                    }}
                    onKeyDown={(e) => {
                      handleEntityKeyDown(e, { kind: 'zone', id: haz.zoneId });
                    }}
                  >
                    <polygon
                      points={polygonToPoints(haz.polygon)}
                      fill={style.fill}
                      stroke={selected ? '#fde047' : style.stroke}
                      strokeWidth={selected ? 3 : 2.25}
                    />
                    {anchorPt && (
                      <text
                        x={anchorPt.x}
                        y={anchorPt.y - 4}
                        fill="#fecaca"
                        fontSize={9}
                        fontWeight={700}
                        fontFamily="var(--font-mono)"
                        style={{ pointerEvents: 'none' }}
                      >
                        HAZ L{String(haz.level)}
                      </text>
                    )}
                  </g>
                );
              })}
            </g>

            {/* Active RoutePlan Polylines */}
            <g>
              {routes.map((route) => {
                const isDetour = route.variant === 'detour';
                const pathD = polylineToPath(route.polyline);
                if (!pathD) return null;
                const mid = routeMidpoint(route.polyline);
                return (
                  <g key={route.id}>
                    <path
                      d={pathD}
                      fill="none"
                      stroke={isDetour ? '#38bdf8' : '#94a3b8'}
                      strokeWidth={isDetour ? 3.5 : 2}
                      strokeDasharray={isDetour ? undefined : '6 5'}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeOpacity={isDetour ? 0.95 : 0.7}
                    />
                    {mid && (
                      <text
                        x={mid.x}
                        y={mid.y - 6}
                        textAnchor="middle"
                        fill={isDetour ? '#bae6fd' : '#cbd5e1'}
                        fontSize={9}
                        fontWeight={700}
                        fontFamily="var(--font-mono)"
                      >
                        {isDetour ? 'DETOUR' : 'BASE'}
                      </text>
                    )}
                  </g>
                );
              })}
            </g>

            {/* Depots (Square/Warehouse Marker) */}
            <g>
              {depots.map((depot) => {
                const pt = projectLatLng(depot.loc);
                const selected = isEntitySelected(selectedEntity, 'depot', depot.id);
                return (
                  <g
                    key={depot.id}
                    role="button"
                    tabIndex={0}
                    aria-label={`Depot ${depot.name}`}
                    aria-pressed={selected}
                    style={{ cursor: 'pointer' }}
                    onClick={() => {
                      selectEntity({ kind: 'depot', id: depot.id });
                    }}
                    onKeyDown={(e) => {
                      handleEntityKeyDown(e, { kind: 'depot', id: depot.id });
                    }}
                  >
                    <rect
                      x={pt.x - 9}
                      y={pt.y - 9}
                      width={18}
                      height={18}
                      rx={2}
                      fill="#172e54"
                      stroke={selected ? '#fde047' : '#60a5fa'}
                      strokeWidth={selected ? 3 : 2}
                    />
                    <text
                      x={pt.x}
                      y={pt.y + 3.5}
                      textAnchor="middle"
                      fill="#eff6ff"
                      fontSize={10}
                      fontWeight={700}
                      fontFamily="var(--font-mono)"
                      style={{ pointerEvents: 'none' }}
                    >
                      D
                    </text>
                    <text
                      x={pt.x}
                      y={pt.y + 21}
                      textAnchor="middle"
                      fill="#bae6fd"
                      fontSize={10}
                      fontWeight={600}
                      style={{ pointerEvents: 'none' }}
                    >
                      {depot.name}
                    </text>
                  </g>
                );
              })}
            </g>

            {/* Camps (Triangle/Tent Marker) */}
            <g>
              {camps.map((camp) => {
                const pt = projectLatLng(camp.loc);
                const selected = isEntitySelected(selectedEntity, 'camp', camp.id);
                const triPoints = `${pt.x.toFixed(1)},${(pt.y - 10).toFixed(1)} ${(pt.x - 10).toFixed(1)},${(pt.y + 8).toFixed(1)} ${(pt.x + 10).toFixed(1)},${(pt.y + 8).toFixed(1)}`;
                return (
                  <g
                    key={camp.id}
                    role="button"
                    tabIndex={0}
                    aria-label={`Camp ${camp.name}`}
                    aria-pressed={selected}
                    style={{ cursor: 'pointer' }}
                    onClick={() => {
                      selectEntity({ kind: 'camp', id: camp.id });
                    }}
                    onKeyDown={(e) => {
                      handleEntityKeyDown(e, { kind: 'camp', id: camp.id });
                    }}
                  >
                    <polygon
                      points={triPoints}
                      fill="#0f2f1e"
                      stroke={selected ? '#fde047' : '#4ade80'}
                      strokeWidth={selected ? 3 : 2}
                      strokeLinejoin="round"
                    />
                    <text
                      x={pt.x}
                      y={pt.y + 20}
                      textAnchor="middle"
                      fill="#bbf7d0"
                      fontSize={10}
                      fontWeight={600}
                      style={{ pointerEvents: 'none' }}
                    >
                      {camp.name}
                    </text>
                  </g>
                );
              })}
            </g>

            {/* Vehicles (RAF-interpolated positions) */}
            <g>
              {vehicles.map((v) => {
                const loc = displayLocs[v.id] ?? v.loc;
                const pt = projectLatLng(loc);
                const selected = isEntitySelected(selectedEntity, 'vehicle', v.id);
                const vColor = getVehicleColor(v.state);

                return (
                  <g
                    key={v.id}
                    role="button"
                    tabIndex={0}
                    aria-label={`Vehicle ${v.id} (${v.type}, ${v.state})`}
                    aria-pressed={selected}
                    style={{ cursor: 'pointer' }}
                    onClick={() => {
                      selectEntity({ kind: 'vehicle', id: v.id });
                    }}
                    onKeyDown={(e) => {
                      handleEntityKeyDown(e, { kind: 'vehicle', id: v.id });
                    }}
                  >
                    {selected && (
                      <circle
                        cx={pt.x}
                        cy={pt.y}
                        r={15}
                        fill="none"
                        stroke="#fde047"
                        strokeWidth={2.5}
                      />
                    )}
                    <circle
                      cx={pt.x}
                      cy={pt.y}
                      r={10}
                      fill="#0d1320"
                      stroke={vColor}
                      strokeWidth={2.5}
                    />
                    <text
                      x={pt.x}
                      y={pt.y + 3.5}
                      textAnchor="middle"
                      fill={vColor}
                      fontSize={10}
                      fontWeight={700}
                      fontFamily="var(--font-mono)"
                      style={{ pointerEvents: 'none' }}
                    >
                      {getVehicleBadge(v.type)}
                    </text>
                    <text
                      x={pt.x + 14}
                      y={pt.y + 3}
                      fill="#f3f6fc"
                      fontSize={9.5}
                      fontWeight={700}
                      fontFamily="var(--font-mono)"
                      style={{ pointerEvents: 'none' }}
                    >
                      {v.id}
                    </text>
                  </g>
                );
              })}
            </g>
          </svg>
        )}

        {/* Map Legend & OSM Attribution */}
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '0.5rem',
            padding: '0.4rem 0.75rem',
            backgroundColor: 'var(--bg-elevated)',
            borderTop: '1px solid var(--border-subtle)',
            fontSize: '0.72rem',
            color: 'var(--text-secondary)',
          }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.6rem', alignItems: 'center' }}>
            <span>■ Depot</span>
            <span>▲ Camp</span>
            <span>● Vehicle</span>
            <span>╌ Baseline Route</span>
            <span>━ Detour Route</span>
          </div>
          <span>Hyderabad 17.22°–17.66°N · Vector / © OpenStreetMap contributors</span>
        </div>
      </div>

      {/* Keyboard-focusable Entity Quick-Inspect Strip */}
      <div
        role="region"
        aria-label="Map entity selector"
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: '0.35rem',
          padding: '0.5rem 0.75rem',
          backgroundColor: 'var(--bg-inset)',
          borderTop: '1px solid var(--border-subtle)',
          maxBlockSize: '96px',
          overflowY: 'auto',
        }}
      >
        {vehicles.map((v) => {
          const active = isEntitySelected(selectedEntity, 'vehicle', v.id);
          return (
            <button
              key={`btn-v-${v.id}`}
              type="button"
              className={`btn btn-sm ${active ? 'btn-primary' : ''}`}
              aria-pressed={active}
              aria-label={`Inspect vehicle ${v.id} (${v.state})`}
              onClick={() => {
                selectEntity({ kind: 'vehicle', id: v.id });
              }}
            >
              {v.id} ({v.state})
            </button>
          );
        })}
        {depots.map((d) => {
          const active = isEntitySelected(selectedEntity, 'depot', d.id);
          return (
            <button
              key={`btn-d-${d.id}`}
              type="button"
              className={`btn btn-sm ${active ? 'btn-primary' : ''}`}
              aria-pressed={active}
              aria-label={`Inspect depot ${d.name}`}
              onClick={() => {
                selectEntity({ kind: 'depot', id: d.id });
              }}
            >
              Depot: {d.name}
            </button>
          );
        })}
        {camps.map((c) => {
          const active = isEntitySelected(selectedEntity, 'camp', c.id);
          return (
            <button
              key={`btn-c-${c.id}`}
              type="button"
              className={`btn btn-sm ${active ? 'btn-primary' : ''}`}
              aria-pressed={active}
              aria-label={`Inspect camp ${c.name}`}
              onClick={() => {
                selectEntity({ kind: 'camp', id: c.id });
              }}
            >
              Camp: {c.name}
            </button>
          );
        })}
        {zones.map((z) => {
          const zs = zoneStates[z.id];
          const danger = zs ? zs.danger : 0;
          const active = isEntitySelected(selectedEntity, 'zone', z.id);
          return (
            <button
              key={`btn-z-${z.id}`}
              type="button"
              className={`btn btn-sm ${active ? 'btn-primary' : ''}`}
              aria-pressed={active}
              aria-label={`Inspect zone ${z.name}, danger level ${String(danger)}`}
              onClick={() => {
                selectEntity({ kind: 'zone', id: z.id });
              }}
            >
              {z.name} (L{String(danger)})
            </button>
          );
        })}
      </div>
    </section>
  );
}
