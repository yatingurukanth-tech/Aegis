import { formatSimTime } from '../../lib/formatters.js';
import type { Hazard, RoutePlan, Vehicle } from '../../types/contracts.js';
import { IconAlert, IconCheck, IconPause, IconShield, IconTruck } from '../Icons.js';

function VehicleStateBadge({ state }: { state: Vehicle['state'] }) {
  switch (state) {
    case 'enroute':
    case 'returning':
      return (
        <span className="badge badge-info">
          <IconTruck size={12} />
          <span>{state}</span>
        </span>
      );
    case 'loading':
      return (
        <span className="badge badge-watch">
          <IconTruck size={12} />
          <span>{state}</span>
        </span>
      );
    case 'holding':
      return (
        <span className="badge badge-warn">
          <IconPause size={12} />
          <span>{state}</span>
        </span>
      );
    case 'delivered':
      return (
        <span className="badge badge-ok">
          <IconCheck size={12} />
          <span>{state}</span>
        </span>
      );
    case 'idle':
      return (
        <span className="badge">
          <IconShield size={12} />
          <span>{state}</span>
        </span>
      );
  }
}

export interface FleetTabProps {
  panelId: string;
  tabId: string;
  vehicles: readonly Vehicle[];
  routesById: ReadonlyMap<string, RoutePlan>;
  hazards: readonly Hazard[];
}

export function FleetTab({ panelId, tabId, vehicles, routesById, hazards }: FleetTabProps) {
  return (
    <div
      id={panelId}
      role="tabpanel"
      aria-labelledby={tabId}
      style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}
    >
      <div
        tabIndex={0}
        role="region"
        aria-label="Fleet and active routes"
        className="table-wrapper"
      >
        <table className="data-table">
          <caption>Fleet &amp; Active Routes ({String(vehicles.length)})</caption>
          <thead>
            <tr>
              <th scope="col">Vehicle</th>
              <th scope="col">Type</th>
              <th scope="col">State</th>
              <th scope="col">Progress</th>
              <th scope="col">Route</th>
              <th scope="col">Hazards Hit</th>
              <th scope="col">Why</th>
            </tr>
          </thead>
          <tbody>
            {vehicles.length === 0 ? (
              <tr>
                <td colSpan={7}>No vehicles assigned.</td>
              </tr>
            ) : (
              vehicles.map((v) => {
                const route = v.routeId ? routesById.get(v.routeId) : undefined;
                const hazardsHitText = route
                  ? route.hazardsHit.length > 0
                    ? route.hazardsHit.join(', ')
                    : 'None'
                  : '—';
                return (
                  <tr key={v.id}>
                    <th scope="row" style={{ whiteSpace: 'nowrap' }}>
                      {v.id}
                    </th>
                    <td>{v.type}</td>
                    <td>
                      <VehicleStateBadge state={v.state} />
                    </td>
                    <td>
                      {(v.progressM / 1000).toFixed(2)} km
                      {route ? ` / ${(route.distanceM / 1000).toFixed(2)} km` : ''}
                    </td>
                    <td>
                      {route ? (
                        <span
                          className={`badge ${
                            route.hazardsHit.length > 0
                              ? 'badge-crit'
                              : route.variant === 'detour'
                                ? 'badge-info'
                                : 'badge-ok'
                          }`}
                        >
                          {route.variant}
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td>{hazardsHitText}</td>
                    <td>{route?.reason ?? '—'}</td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <div tabIndex={0} role="region" aria-label="Active hazards" className="table-wrapper">
        <table className="data-table">
          <caption>Active Hazards ({String(hazards.length)})</caption>
          <thead>
            <tr>
              <th scope="col">Hazard</th>
              <th scope="col">Zone</th>
              <th scope="col">Level</th>
              <th scope="col">Activated</th>
            </tr>
          </thead>
          <tbody>
            {hazards.length === 0 ? (
              <tr>
                <td colSpan={4}>No active hazards.</td>
              </tr>
            ) : (
              hazards.map((h) => (
                <tr key={h.id}>
                  <th scope="row">{h.id}</th>
                  <td>{h.zoneId}</td>
                  <td>
                    <span className="badge badge-crit">
                      <IconAlert size={12} />
                      <span>L{String(h.level)}</span>
                    </span>
                  </td>
                  <td>{formatSimTime(h.activatedSim)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
