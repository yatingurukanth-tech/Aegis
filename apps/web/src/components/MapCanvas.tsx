import { useEffect, useMemo, useRef, useState } from 'react';
import { useSwarmStore } from '../store/useSwarmStore.js';
import type {
  Camp,
  Depot,
  Hazard,
  RoutePlan,
  Vehicle,
  Zone,
  ZoneState,
} from '../types/contracts.js';
import {
  MAP_VIEW_H,
  MAP_VIEW_W,
  type GoogleMapInstance,
  type GoogleMapOverlay,
  type Point,
  getGoogleNamespace,
} from './map/mapGeometry.js';
import { MapInspectorBar } from './map/MapInspectorBar.js';
import { TacticalSvgMap } from './map/TacticalSvgMap.js';
import { useVehicleInterpolation } from './map/useVehicleInterpolation.js';

function LiveTacticalSvgMap(props: Omit<Parameters<typeof TacticalSvgMap>[0], 'displayLocs'>) {
  const displayLocs = useVehicleInterpolation(props.vehicles);
  return <TacticalSvgMap {...props} displayLocs={displayLocs} />;
}

/**
 * Interactive Hyderabad tactical map rendering Google Maps JS when configured,
 * falling back cleanly to a decluttered, keyboard-accessible SVG corridor map.
 */
export function MapCanvas() {
  const snapshot = useSwarmStore((s) => s.snapshot);
  const config = useSwarmStore((s) => s.config);
  const selectedEntity = useSwarmStore((s) => s.selectedEntity);
  const selectEntity = useSwarmStore((s) => s.selectEntity);

  const gmapContainerRef = useRef<HTMLDivElement | null>(null);
  const gmapInstanceRef = useRef<GoogleMapInstance | null>(null);
  const [gmapsState, setGmapsState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [showCalmZones, setShowCalmZones] = useState(false);

  const shouldUseGoogleMaps =
    Boolean(config.mapsKey) && config.mapProvider !== 'leaflet' && gmapsState !== 'error';
  const showGoogleMaps = shouldUseGoogleMaps && gmapsState === 'ready';

  useEffect(() => {
    const mapsKey = config.mapsKey;
    if (!mapsKey || config.mapProvider === 'leaflet') {
      setGmapsState('idle');
      return;
    }

    let cancelled = false;
    const initMap = (): void => {
      if (cancelled) return;
      const MapCtor = getGoogleNamespace()?.maps?.Map;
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

    if (getGoogleNamespace()?.maps?.Map) {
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
    script.onload = initMap;
    script.onerror = () => {
      if (!cancelled) setGmapsState('error');
    };
    document.head.appendChild(script);

    return () => {
      cancelled = true;
    };
  }, [config.mapsKey, config.mapProvider]);

  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<Point>({ x: 0, y: 0 });

  const viewBox = useMemo(() => {
    const w = MAP_VIEW_W / zoom;
    const h = MAP_VIEW_H / zoom;
    const minX = Math.max(0, Math.min(MAP_VIEW_W - w, (MAP_VIEW_W - w) / 2 + pan.x));
    const minY = Math.max(0, Math.min(MAP_VIEW_H - h, (MAP_VIEW_H - h) / 2 + pan.y));
    return `${minX.toFixed(1)} ${minY.toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)}`;
  }, [zoom, pan]);

  const zones: Zone[] = snapshot?.zones ?? [];
  const zoneStates: Record<string, ZoneState> = snapshot?.zoneStates ?? {};
  const hazards: Hazard[] = snapshot?.hazards ?? [];
  const depots: Depot[] = snapshot?.depots ?? [];
  const camps: Camp[] = snapshot?.camps ?? [];
  const vehicles: Vehicle[] = snapshot?.vehicles ?? [];
  const routes: RoutePlan[] = snapshot?.routes ?? [];

  // Sync live hazards, routes, depots, camps, and fleet markers onto Google Maps when active
  useEffect(() => {
    if (!showGoogleMaps || !gmapInstanceRef.current) return;
    const maps = getGoogleNamespace()?.maps;
    if (!maps) return;
    const map = gmapInstanceRef.current;
    const overlays: GoogleMapOverlay[] = [];

    if (maps.Polygon) {
      for (const h of hazards) {
        const poly = new maps.Polygon({
          map,
          paths: h.polygon,
          strokeColor: h.level >= 3 ? '#ef4444' : '#f59e0b',
          strokeOpacity: 0.9,
          strokeWeight: 2,
          fillColor: h.level >= 3 ? '#ef4444' : '#f59e0b',
          fillOpacity: 0.25,
        });
        poly.addListener?.('click', () => {
          selectEntity({ kind: 'zone', id: h.zoneId });
        });
        overlays.push(poly);
      }
    }

    if (maps.Polyline) {
      for (const r of routes) {
        if (r.polyline.length < 2) continue;
        const line = new maps.Polyline({
          map,
          path: r.polyline,
          strokeColor: r.variant === 'detour' ? '#38bdf8' : '#94a3b8',
          strokeOpacity: 0.9,
          strokeWeight: r.variant === 'detour' ? 4 : 2,
        });
        overlays.push(line);
      }
    }

    if (maps.Marker) {
      for (const d of depots) {
        const m = new maps.Marker({ map, position: d.loc, title: `Depot: ${d.name}` });
        m.addListener?.('click', () => {
          selectEntity({ kind: 'depot', id: d.id });
        });
        overlays.push(m);
      }
      for (const c of camps) {
        const m = new maps.Marker({ map, position: c.loc, title: `Camp: ${c.name}` });
        m.addListener?.('click', () => {
          selectEntity({ kind: 'camp', id: c.id });
        });
        overlays.push(m);
      }
      for (const v of vehicles) {
        const m = new maps.Marker({
          map,
          position: v.loc,
          title: `${v.id} (${v.state})`,
        });
        m.addListener?.('click', () => {
          selectEntity({ kind: 'vehicle', id: v.id });
        });
        overlays.push(m);
      }
    }

    return () => {
      for (const overlay of overlays) {
        overlay.setMap(null);
      }
    };
  }, [showGoogleMaps, hazards, routes, depots, camps, vehicles, selectEntity]);

  return (
    <section
      className="panel"
      aria-label="Hyderabad Tactical Map"
      style={{ position: 'relative', minBlockSize: '420px' }}
    >
      <header className="panel-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <h2 className="panel-title">Hyderabad Corridor Map</h2>
          <span className="badge badge-info">
            {showGoogleMaps ? 'GOOGLE MAPS' : 'TACTICAL VECTOR'}
          </span>
          {hazards.length > 0 && (
            <span className="badge badge-crit">
              {String(hazards.length)} active hazard{hazards.length === 1 ? '' : 's'}
            </span>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flexWrap: 'wrap' }}>
          {!showGoogleMaps && (
            <>
              <button
                type="button"
                className={`btn btn-sm ${showCalmZones ? 'btn-primary' : ''}`}
                aria-pressed={showCalmZones}
                onClick={() => {
                  setShowCalmZones((v) => !v);
                }}
              >
                {showCalmZones ? 'All Zones' : 'Active Zones'}
              </button>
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
            style={{
              display: showGoogleMaps ? 'block' : 'none',
              width: '100%',
              height: '100%',
              minBlockSize: '360px',
            }}
          />
        ) : null}
        {!showGoogleMaps ? (
          <LiveTacticalSvgMap
            viewBox={viewBox}
            zoom={zoom}
            pan={pan}
            onPanChange={setPan}
            showCalmZones={showCalmZones}
            zones={zones}
            zoneStates={zoneStates}
            hazards={hazards}
            routes={routes}
            depots={depots}
            camps={camps}
            vehicles={vehicles}
            selectedEntity={selectedEntity}
            onSelectEntity={selectEntity}
          />
        ) : null}

        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '0.5rem',
            padding: '0.35rem 0.75rem',
            backgroundColor: 'var(--bg-elevated)',
            borderTop: '1px solid var(--border-subtle)',
            fontSize: '0.72rem',
            color: 'var(--text-secondary)',
          }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.65rem', alignItems: 'center' }}>
            <span>
              <span aria-hidden="true" style={{ color: '#60a5fa' }}>
                ■{' '}
              </span>
              Depot
            </span>
            <span>
              <span aria-hidden="true" style={{ color: '#4ade80' }}>
                ▲{' '}
              </span>
              Camp
            </span>
            <span>
              <span aria-hidden="true" style={{ color: '#38bdf8' }}>
                ●{' '}
              </span>
              Fleet
            </span>
            <span>
              <span aria-hidden="true" style={{ color: '#94a3b8' }}>
                ╌{' '}
              </span>
              Baseline
            </span>
            <span>
              <span aria-hidden="true" style={{ color: '#38bdf8' }}>
                ━{' '}
              </span>
              Detour
            </span>
          </div>
          <span>
            {showGoogleMaps
              ? 'Hyderabad Corridor · Google Maps'
              : 'Hyderabad Corridor · Tactical Vector Grid'}
          </span>
        </div>
      </div>

      <MapInspectorBar
        selectedEntity={selectedEntity}
        onSelectEntity={selectEntity}
        vehicles={vehicles}
        depots={depots}
        camps={camps}
        zones={zones}
        zoneStates={zoneStates}
        routes={routes}
      />
    </section>
  );
}
