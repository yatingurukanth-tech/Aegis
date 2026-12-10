import { formatItemsSummary } from '../../lib/formatters.js';
import type { SelectedEntity } from '../../store/useSwarmStore.js';
import type { Camp, Depot, RoutePlan, Vehicle, Zone, ZoneState } from '../../types/contracts.js';
import { formatVehicleCallsign } from './mapGeometry.js';

export interface MapInspectorBarProps {
  selectedEntity: SelectedEntity | null;
  onSelectEntity: (entity: SelectedEntity | null) => void;
  vehicles: readonly Vehicle[];
  depots: readonly Depot[];
  camps: readonly Camp[];
  zones: readonly Zone[];
  zoneStates: Record<string, ZoneState>;
  routes: readonly RoutePlan[];
}

function renderSelectedSummary(
  props: MapInspectorBarProps,
): { title: string; detail: string } | null {
  const { selectedEntity, vehicles, depots, camps, zones, zoneStates, routes } = props;
  if (!selectedEntity) return null;

  if (selectedEntity.kind === 'vehicle') {
    const v = vehicles.find((item) => item.id === selectedEntity.id);
    if (!v) return null;
    const route = v.routeId ? routes.find((r) => r.id === v.routeId) : undefined;
    const cargoText = formatItemsSummary(v.cargo);
    const routeInfo = route
      ? `${route.variant} (${String(Math.round(route.distanceM / 100) / 10)} km)${route.reason ? ` · ${route.reason}` : ''}`
      : 'parked at hub';
    return {
      title: `${formatVehicleCallsign(v.id)} (${v.id})`,
      detail: `${v.state.toUpperCase()} · Cargo: ${cargoText} · Route: ${routeInfo}`,
    };
  }

  if (selectedEntity.kind === 'depot') {
    const d = depots.find((item) => item.id === selectedEntity.id);
    if (!d) return null;
    return {
      title: d.name,
      detail: `Water ${d.stock.water_l.toLocaleString()} L · Food ${String(d.stock.food_kits)} · Med ${String(d.stock.med_kits)} · Gen ${String(d.stock.generators)}`,
    };
  }

  if (selectedEntity.kind === 'camp') {
    const c = camps.find((item) => item.id === selectedEntity.id);
    if (!c) return null;
    return {
      title: c.name,
      detail: `Relief destination (${c.loc.lat.toFixed(3)}°N, ${c.loc.lng.toFixed(3)}°E)`,
    };
  }

  const z = zones.find((item) => item.id === selectedEntity.id);
  if (!z) return null;
  const zs = zoneStates[z.id];
  const danger = zs?.danger ?? 0;
  const rain = zs?.rainMmH ?? 0;
  const closure = zs?.closure ? 'CLOSED' : 'OPEN';
  const ratioText =
    zs?.dischargeRatio !== undefined ? ` · River ${zs.dischargeRatio.toFixed(1)}×` : '';
  return {
    title: z.name,
    detail: `${z.kind} · Danger L${String(danger)} (${closure}) · Rain ${rain.toFixed(1)} mm/h${ratioText}`,
  };
}

/**
 * Compact map entity selector and focused telemetry bar replacing the 29-button clutter strip.
 */
export function MapInspectorBar(props: MapInspectorBarProps) {
  const { selectedEntity, onSelectEntity, vehicles, depots, camps, zones, zoneStates } = props;
  const summary = renderSelectedSummary(props);
  const selectValue = selectedEntity ? `${selectedEntity.kind}:${selectedEntity.id}` : '';

  return (
    <div
      role="region"
      aria-label="Map entity inspector"
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '0.5rem',
        padding: '0.45rem 0.75rem',
        backgroundColor: 'var(--bg-inset)',
        borderTop: '1px solid var(--border-subtle)',
        fontSize: '0.78rem',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', minWidth: 0, flex: 1 }}>
        <label htmlFor="map-entity-select" className="visually-hidden">
          Inspect map entity
        </label>
        <select
          id="map-entity-select"
          className="field-control"
          aria-label="Inspect map entity"
          value={selectValue}
          onChange={(e) => {
            const raw = e.target.value;
            if (!raw) {
              onSelectEntity(null);
              return;
            }
            const colonIdx = raw.indexOf(':');
            if (colonIdx <= 0) return;
            const kind = raw.slice(0, colonIdx) as SelectedEntity['kind'];
            const id = raw.slice(colonIdx + 1);
            if (id.length > 0) {
              onSelectEntity({ kind, id });
            }
          }}
          style={{ maxInlineSize: '190px', fontSize: '0.76rem', padding: '0.2rem 0.4rem' }}
        >
          <option value="">Inspect entity…</option>
          <optgroup label="Fleet Vehicles">
            {vehicles.map((v) => (
              <option key={v.id} value={`vehicle:${v.id}`}>
                {formatVehicleCallsign(v.id)} · {v.id} ({v.state})
              </option>
            ))}
          </optgroup>
          <optgroup label="Supply Depots">
            {depots.map((d) => (
              <option key={d.id} value={`depot:${d.id}`}>
                {d.name}
              </option>
            ))}
          </optgroup>
          <optgroup label="Relief Camps">
            {camps.map((c) => (
              <option key={c.id} value={`camp:${c.id}`}>
                {c.name}
              </option>
            ))}
          </optgroup>
          <optgroup label="Flood Zones">
            {zones.map((z) => {
              const danger = zoneStates[z.id]?.danger ?? 0;
              return (
                <option key={z.id} value={`zone:${z.id}`}>
                  {z.name} (L{String(danger)})
                </option>
              );
            })}
          </optgroup>
        </select>

        {summary ? (
          <div
            style={{
              minWidth: 0,
              display: 'flex',
              flexWrap: 'wrap',
              gap: '0.35rem',
              alignItems: 'center',
            }}
          >
            <strong style={{ color: 'var(--text-primary)' }}>{summary.title}:</strong>
            <span style={{ color: 'var(--text-secondary)', overflowWrap: 'anywhere' }}>
              {summary.detail}
            </span>
          </div>
        ) : (
          <span style={{ color: 'var(--text-muted)' }}>
            Select any hub, camp, vehicle, or hazard zone on the map for live telemetry.
          </span>
        )}
      </div>

      {summary && (
        <button
          type="button"
          className="btn btn-sm"
          aria-label="Clear map selection"
          onClick={() => {
            onSelectEntity(null);
          }}
        >
          Clear
        </button>
      )}
    </div>
  );
}
