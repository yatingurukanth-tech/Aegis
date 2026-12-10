import { useMemo, useRef, type CSSProperties, type KeyboardEvent } from 'react';
import type { SelectedEntity } from '../../store/useSwarmStore.js';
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
} from '../../types/contracts.js';
import {
  LAT_GRID,
  LNG_GRID,
  MAP_BBOX,
  MAP_PAD,
  MAP_VIEW_H,
  MAP_VIEW_W,
  MUSI_RIVER_COORDS,
  type Point,
  computeVehicleMapPoints,
  formatCampMapLabel,
  formatDepotMapLabel,
  formatVehicleCallsign,
  formatZoneMapLabel,
  getDangerStyle,
  getVehicleBadge,
  getVehicleColor,
  isEntitySelected,
  polygonToPoints,
  polylineToPath,
  projectLatLng,
  routeMidpoint,
} from './mapGeometry.js';

export interface TacticalSvgMapProps {
  viewBox: string;
  zoom: number;
  pan: Point;
  onPanChange: (nextPan: Point) => void;
  showCalmZones: boolean;
  zones: readonly Zone[];
  zoneStates: Record<string, ZoneState>;
  hazards: readonly Hazard[];
  routes: readonly RoutePlan[];
  depots: readonly Depot[];
  camps: readonly Camp[];
  vehicles: readonly Vehicle[];
  displayLocs: Record<string, LatLng>;
  selectedEntity: SelectedEntity | null;
  onSelectEntity: (entity: SelectedEntity) => void;
}

const LABEL_HALO_STYLE: CSSProperties = {
  pointerEvents: 'none',
  paintOrder: 'stroke',
  stroke: '#090d16',
  strokeWidth: 3.5,
  strokeLinejoin: 'round',
};

function handleEntityKeyDown(
  e: KeyboardEvent<SVGGElement>,
  entity: SelectedEntity,
  onSelect: (entity: SelectedEntity) => void,
): void {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    onSelect(entity);
  }
}

/**
 * Clean tactical SVG map layer showing Hyderabad corridors, active hazards,
 * supply hubs, relief camps, and active convoy routes with haloed, non-overlapping labels.
 */
export function TacticalSvgMap({
  viewBox,
  zoom,
  pan,
  onPanChange,
  showCalmZones,
  zones,
  zoneStates,
  hazards,
  routes,
  depots,
  camps,
  vehicles,
  displayLocs,
  selectedEntity,
  onSelectEntity,
}: TacticalSvgMapProps) {
  const dragRef = useRef<{ startX: number; startY: number; origPan: Point } | null>(null);

  const activeHazardByZone = useMemo(() => new Map(hazards.map((h) => [h.zoneId, h])), [hazards]);

  const vehiclePoints = useMemo(
    () => computeVehicleMapPoints(vehicles, displayLocs),
    [vehicles, displayLocs],
  );

  const visibleZones = useMemo(
    () =>
      zones.filter((zone) => {
        if (showCalmZones) return true;
        const danger = zoneStates[zone.id]?.danger ?? 0;
        const selected = isEntitySelected(selectedEntity, 'zone', zone.id);
        return danger >= 1 || activeHazardByZone.has(zone.id) || selected;
      }),
    [zones, showCalmZones, zoneStates, selectedEntity, activeHazardByZone],
  );

  return (
    <svg
      role="group"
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
        e.currentTarget.setPointerCapture(e.pointerId);
        dragRef.current = { startX: e.clientX, startY: e.clientY, origPan: pan };
      }}
      onPointerMove={(e) => {
        const drag = dragRef.current;
        if (!drag) return;
        const maxPanX = Math.max(0, (MAP_VIEW_W - MAP_VIEW_W / zoom) / 2);
        const maxPanY = Math.max(0, (MAP_VIEW_H - MAP_VIEW_H / zoom) / 2);
        const dx = (drag.startX - e.clientX) / zoom;
        const dy = (drag.startY - e.clientY) / zoom;
        onPanChange({
          x: Math.max(-maxPanX, Math.min(maxPanX, drag.origPan.x + dx)),
          y: Math.max(-maxPanY, Math.min(maxPanY, drag.origPan.y + dy)),
        });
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
          <rect width="10" height="10" fill="rgba(250, 204, 21, 0.13)" />
          <line
            x1="0"
            y1="0"
            x2="0"
            y2="10"
            stroke="#facc15"
            strokeWidth="1.4"
            strokeOpacity="0.4"
          />
        </pattern>
        <pattern
          id="pattern-hazard-l3"
          width="8"
          height="8"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(45)"
        >
          <rect width="8" height="8" fill="rgba(251, 146, 60, 0.2)" />
          <line
            x1="0"
            y1="0"
            x2="0"
            y2="8"
            stroke="#fb923c"
            strokeWidth="1.8"
            strokeOpacity="0.5"
          />
        </pattern>
        <pattern id="pattern-hazard-l4" width="8" height="8" patternUnits="userSpaceOnUse">
          <rect width="8" height="8" fill="rgba(248, 113, 113, 0.25)" />
          <path d="M0 0 L8 8 M8 0 L0 8" stroke="#f87171" strokeWidth="1.5" strokeOpacity="0.6" />
        </pattern>
      </defs>

      <rect x={0} y={0} width={MAP_VIEW_W} height={MAP_VIEW_H} fill="#090d16" />

      {/* Subtle Coordinate Graticule */}
      <g aria-hidden="true" opacity={0.45}>
        {LAT_GRID.map((lat) => {
          const p = projectLatLng({ lat, lng: MAP_BBOX.minLng });
          return (
            <g key={`lat-${String(lat)}`}>
              <line
                x1={MAP_PAD}
                y1={p.y}
                x2={MAP_VIEW_W - MAP_PAD}
                y2={p.y}
                stroke="#1e293b"
                strokeWidth={1}
                strokeDasharray="2 6"
              />
              <text x={6} y={p.y + 3} fill="#64748b" fontSize={9} fontFamily="var(--font-mono)">
                {lat.toFixed(1)}°N
              </text>
            </g>
          );
        })}
        {LNG_GRID.map((lng) => {
          const p = projectLatLng({ lat: MAP_BBOX.minLat, lng });
          return (
            <g key={`lng-${String(lng)}`}>
              <line
                x1={p.x}
                y1={MAP_PAD}
                x2={p.x}
                y2={MAP_VIEW_H - MAP_PAD}
                stroke="#1e293b"
                strokeWidth={1}
                strokeDasharray="2 6"
              />
              <text
                x={p.x - 14}
                y={MAP_VIEW_H - 10}
                fill="#64748b"
                fontSize={9}
                fontFamily="var(--font-mono)"
              >
                {lng.toFixed(1)}°E
              </text>
            </g>
          );
        })}
      </g>

      {/* Musi River Basin */}
      <g aria-hidden="true">
        <path
          d={polylineToPath(MUSI_RIVER_COORDS)}
          fill="none"
          stroke="#0ea5e9"
          strokeOpacity={0.2}
          strokeWidth={12}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d={polylineToPath(MUSI_RIVER_COORDS)}
          fill="none"
          stroke="#38bdf8"
          strokeOpacity={0.45}
          strokeWidth={1.75}
          strokeDasharray="8 6"
          strokeLinecap="round"
        />
        <text
          x={projectLatLng({ lat: 17.372, lng: 78.32 }).x}
          y={projectLatLng({ lat: 17.372, lng: 78.32 }).y - 10}
          fill="#7dd3fc"
          fillOpacity={0.75}
          fontSize={10}
          fontWeight={700}
          fontFamily="var(--font-mono)"
          style={LABEL_HALO_STYLE}
        >
          MUSI RIVER
        </text>
      </g>

      {/* Inflated Hazard Buffer Rings (rendered beneath zone centroids for clean layering) */}
      <g aria-hidden="true">
        {hazards.map((haz) => {
          const style = getDangerStyle(haz.level, true);
          return (
            <polygon
              key={haz.id}
              points={polygonToPoints(haz.polygon)}
              fill={style.fill}
              stroke={style.stroke}
              strokeOpacity={0.75}
              strokeWidth={1.75}
              strokeDasharray="5 3"
              style={{ pointerEvents: 'none' }}
            />
          );
        })}
      </g>

      {/* Flood Monitoring Zones */}
      <g>
        {visibleZones.map((zone) => {
          const zs = zoneStates[zone.id];
          const activeHazard = activeHazardByZone.get(zone.id);
          const danger: DangerLevel = activeHazard ? activeHazard.level : (zs?.danger ?? 0);
          const closure = activeHazard ? true : (zs?.closure ?? false);
          const style = getDangerStyle(danger, closure);
          const selected = isEntitySelected(selectedEntity, 'zone', zone.id);
          const centerPt = projectLatLng(zone.center);
          const showLabel = selected || Boolean(activeHazard) || danger >= 2 || zoom >= 1.5;

          return (
            <g
              key={zone.id}
              role="button"
              tabIndex={0}
              aria-label={`Zone ${zone.name}, ${style.label}`}
              aria-pressed={selected}
              style={{ cursor: 'pointer' }}
              onClick={() => {
                onSelectEntity({ kind: 'zone', id: zone.id });
              }}
              onKeyDown={(e) => {
                handleEntityKeyDown(e, { kind: 'zone', id: zone.id }, onSelectEntity);
              }}
            >
              <polygon
                points={polygonToPoints(zone.polygon)}
                fill={activeHazard ? 'transparent' : style.fill}
                stroke={selected ? '#fde047' : style.stroke}
                strokeOpacity={selected || danger >= 2 ? 0.95 : 0.6}
                strokeWidth={selected ? 2.75 : danger >= 2 ? 1.75 : 1.15}
                strokeDasharray={selected ? undefined : style.dash}
              />
              {showLabel && (
                <text
                  x={centerPt.x}
                  y={centerPt.y + 3}
                  textAnchor="middle"
                  fill={selected ? '#fef08a' : danger === 0 ? '#94a3b8' : style.stroke}
                  fontSize={9.5}
                  fontWeight={700}
                  fontFamily="var(--font-mono)"
                  style={LABEL_HALO_STYLE}
                >
                  {formatZoneMapLabel(zone.name)} · L{String(danger)}
                </text>
              )}
            </g>
          );
        })}
      </g>

      {/* Active RoutePlan Polylines */}
      <g aria-hidden="true">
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
                stroke={isDetour ? '#38bdf8' : '#64748b'}
                strokeWidth={isDetour ? 3 : 1.75}
                strokeDasharray={isDetour ? undefined : '5 5'}
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeOpacity={isDetour ? 0.95 : 0.65}
              />
              {isDetour && mid && (
                <text
                  x={mid.x}
                  y={mid.y - 6}
                  textAnchor="middle"
                  fill="#bae6fd"
                  fontSize={9}
                  fontWeight={700}
                  fontFamily="var(--font-mono)"
                  style={LABEL_HALO_STYLE}
                >
                  SAFE DETOUR
                </text>
              )}
            </g>
          );
        })}
      </g>

      {/* Supply Depots */}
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
                onSelectEntity({ kind: 'depot', id: depot.id });
              }}
              onKeyDown={(e) => {
                handleEntityKeyDown(e, { kind: 'depot', id: depot.id }, onSelectEntity);
              }}
            >
              <rect
                x={pt.x - 8}
                y={pt.y - 8}
                width={16}
                height={16}
                rx={3}
                fill="#172e54"
                stroke={selected ? '#fde047' : '#60a5fa'}
                strokeWidth={selected ? 2.75 : 1.75}
              />
              <text
                x={pt.x}
                y={pt.y + 3.5}
                textAnchor="middle"
                fill="#eff6ff"
                fontSize={9.5}
                fontWeight={700}
                fontFamily="var(--font-mono)"
                style={{ pointerEvents: 'none' }}
              >
                D
              </text>
              <text
                x={pt.x}
                y={pt.y + 19}
                textAnchor="middle"
                fill="#bae6fd"
                fontSize={9.5}
                fontWeight={600}
                style={LABEL_HALO_STYLE}
              >
                {formatDepotMapLabel(depot.name)}
              </text>
            </g>
          );
        })}
      </g>

      {/* Relief Camps */}
      <g>
        {camps.map((camp) => {
          const pt = projectLatLng(camp.loc);
          const selected = isEntitySelected(selectedEntity, 'camp', camp.id);
          const triPoints = `${pt.x.toFixed(1)},${(pt.y - 9).toFixed(1)} ${(pt.x - 9).toFixed(1)},${(pt.y + 7).toFixed(1)} ${(pt.x + 9).toFixed(1)},${(pt.y + 7).toFixed(1)}`;
          return (
            <g
              key={camp.id}
              role="button"
              tabIndex={0}
              aria-label={`Camp ${camp.name}`}
              aria-pressed={selected}
              style={{ cursor: 'pointer' }}
              onClick={() => {
                onSelectEntity({ kind: 'camp', id: camp.id });
              }}
              onKeyDown={(e) => {
                handleEntityKeyDown(e, { kind: 'camp', id: camp.id }, onSelectEntity);
              }}
            >
              <polygon
                points={triPoints}
                fill="#0f2f1e"
                stroke={selected ? '#fde047' : '#4ade80'}
                strokeWidth={selected ? 2.75 : 1.75}
                strokeLinejoin="round"
              />
              <text
                x={pt.x}
                y={pt.y + 18}
                textAnchor="middle"
                fill="#bbf7d0"
                fontSize={9.5}
                fontWeight={600}
                style={LABEL_HALO_STYLE}
              >
                {formatCampMapLabel(camp.name)}
              </text>
            </g>
          );
        })}
      </g>

      {/* Fleet Vehicles (parked vehicles fan cleanly around hubs; labels shown when active/selected) */}
      <g>
        {vehicles.map((v) => {
          const pt = vehiclePoints.get(v.id) ?? projectLatLng(displayLocs[v.id] ?? v.loc);
          const selected = isEntitySelected(selectedEntity, 'vehicle', v.id);
          const vColor = getVehicleColor(v.state);
          const showCallsign =
            selected || v.state === 'enroute' || v.state === 'holding' || v.state === 'returning';

          return (
            <g
              key={v.id}
              role="button"
              tabIndex={0}
              aria-label={`Vehicle ${v.id} (${v.type}, ${v.state})`}
              aria-pressed={selected}
              style={{ cursor: 'pointer' }}
              onClick={() => {
                onSelectEntity({ kind: 'vehicle', id: v.id });
              }}
              onKeyDown={(e) => {
                handleEntityKeyDown(e, { kind: 'vehicle', id: v.id }, onSelectEntity);
              }}
            >
              {selected && (
                <circle
                  cx={pt.x}
                  cy={pt.y}
                  r={13}
                  fill="none"
                  stroke="#fde047"
                  strokeWidth={2.25}
                />
              )}
              <circle
                cx={pt.x}
                cy={pt.y}
                r={showCallsign ? 9 : 7}
                fill="#0d1320"
                stroke={vColor}
                strokeWidth={2}
              />
              <text
                x={pt.x}
                y={pt.y + 3}
                textAnchor="middle"
                fill={vColor}
                fontSize={showCallsign ? 9.5 : 8.5}
                fontWeight={700}
                fontFamily="var(--font-mono)"
                style={{ pointerEvents: 'none' }}
              >
                {getVehicleBadge(v.type)}
              </text>
              {showCallsign && (
                <text
                  x={pt.x + 12}
                  y={pt.y + 3}
                  fill="#f3f6fc"
                  fontSize={9.5}
                  fontWeight={700}
                  fontFamily="var(--font-mono)"
                  style={LABEL_HALO_STYLE}
                >
                  {formatVehicleCallsign(v.id)}
                </text>
              )}
            </g>
          );
        })}
      </g>
    </svg>
  );
}
