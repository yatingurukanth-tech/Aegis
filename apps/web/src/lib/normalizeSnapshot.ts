import type {
  BudgetSnapshot,
  WeatherCellObs,
  WorldSnapshot,
} from '../types/contracts.js';

/**
 * Normalizes a WorldSnapshot from either @aegis/core's P4 schema (simTimeS, paused, fleet, weatherObs)
 * or the local mock SSE fixture (simTime, running, vehicles, weatherCells).
 */
export function normalizeWorldSnapshot(
  raw: WorldSnapshot | Record<string, unknown>,
  fallbackBudget: BudgetSnapshot,
): WorldSnapshot {
  const rec = raw as Record<string, unknown>;
  const simTime =
    typeof rec['simTime'] === 'number'
      ? rec['simTime']
      : typeof rec['simTimeS'] === 'number'
        ? rec['simTimeS']
        : 0;

  const running =
    typeof rec['running'] === 'boolean'
      ? rec['running']
      : typeof rec['paused'] === 'boolean'
        ? !rec['paused']
        : true;

  const vehicles = Array.isArray(rec['vehicles'])
    ? (rec['vehicles'] as WorldSnapshot['vehicles'])
    : Array.isArray(rec['fleet'])
      ? (rec['fleet'] as WorldSnapshot['vehicles'])
      : [];

  let weatherCells: WeatherCellObs[] = [];
  if (rec['weatherObs'] && typeof rec['weatherObs'] === 'object' && !Array.isArray(rec['weatherObs'])) {
    const obsMap = rec['weatherObs'] as Record<string, Record<string, unknown>>;
    const metaList = Array.isArray(rec['weatherCells'])
      ? (rec['weatherCells'] as Array<Record<string, unknown>>)
      : [];
    const metaById = new Map<string, Record<string, unknown>>();
    for (const m of metaList) {
      if (typeof m['id'] === 'string') {
        metaById.set(m['id'], m);
      }
    }
    weatherCells = Object.entries(obsMap).map(([cellId, obs]) => {
      const meta = metaById.get(cellId);
      const loc =
        (meta?.['loc'] as WeatherCellObs['loc'] | undefined) ??
        (obs['loc'] as WeatherCellObs['loc'] | undefined) ?? { lat: 17.385, lng: 78.4867 };
      return {
        cellId,
        name:
          (typeof meta?.['name'] === 'string' ? meta['name'] : undefined) ??
          (typeof obs['name'] === 'string' ? obs['name'] : undefined) ??
          cellId,
        loc,
        rainMmH: typeof obs['rainMmH'] === 'number' ? obs['rainMmH'] : 0,
        windKph: typeof obs['windKph'] === 'number' ? obs['windKph'] : 0,
        ...(Array.isArray(obs['hourlyRainMm'])
          ? { hourlyRainMm: obs['hourlyRainMm'] as number[] }
          : {}),
        ...(typeof obs['stale'] === 'boolean' ? { stale: obs['stale'] } : {}),
      };
    });
  } else if (Array.isArray(rec['weatherCells'])) {
    weatherCells = rec['weatherCells'] as WeatherCellObs[];
  }

  const budget =
    rec['budget'] && typeof rec['budget'] === 'object'
      ? (rec['budget'] as BudgetSnapshot)
      : fallbackBudget;

  return {
    ...(raw as WorldSnapshot),
    scenarioId: typeof rec['scenarioId'] === 'string' ? rec['scenarioId'] : 'cloudburst',
    simTime,
    running,
    vehicles,
    weatherCells,
    brief: (rec['brief'] as WorldSnapshot['brief'] | undefined) ?? null,
    budget,
  };
}
