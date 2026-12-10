import type {
  BudgetSnapshot,
  LatLng,
  RiverObs,
  RoutePlan,
  SituationBrief,
  WeatherCellObs,
  WorldSnapshot,
} from '../types/contracts.js';

// Local decoder avoids pulling @aegis/core's zod schemas into the browser bundle.
function decodePolyline(encoded: string): LatLng[] {
  const points: LatLng[] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  const readDelta = (): number => {
    let shift = 0;
    let result = 0;
    let byte = 0;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);
    return (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
  };
  while (index < encoded.length) {
    lat += readDelta();
    if (index >= encoded.length) break;
    lng += readDelta();
    points.push({ lat: lat / 1e5, lng: lng / 1e5 });
  }
  return points;
}

export function normalizeBudgetSnapshot(
  raw: unknown,
  fallbackBudget: BudgetSnapshot,
): BudgetSnapshot {
  if (!raw || typeof raw !== 'object') {
    return fallbackBudget;
  }
  const b = raw as Record<string, unknown>;
  const num = (key: string, altKey: string | undefined, fallback: number): number => {
    const primary = b[key];
    if (typeof primary === 'number' && Number.isFinite(primary)) return primary;
    if (altKey !== undefined) {
      const secondary = b[altKey];
      if (typeof secondary === 'number' && Number.isFinite(secondary)) return secondary;
    }
    return fallback;
  };

  return {
    cfNeuronsUsed: num('cfNeuronsUsed', undefined, fallbackBudget.cfNeuronsUsed),
    cfNeuronsCap: num('cfNeuronsCap', undefined, fallbackBudget.cfNeuronsCap),
    geminiDecisionsUsed: num('geminiDecisionsUsed', undefined, fallbackBudget.geminiDecisionsUsed),
    geminiDecisionsCap: num('geminiDecisionsCap', undefined, fallbackBudget.geminiDecisionsCap),
    hydrogenCallsUsed: num('hydrogenCallsUsed', undefined, fallbackBudget.hydrogenCallsUsed),
    hydrogenCallsCap: num('hydrogenCallsCap', undefined, fallbackBudget.hydrogenCallsCap),
    mapsCallsUsed: num('mapsCallsUsed', undefined, fallbackBudget.mapsCallsUsed),
    mapsCallsCap: num('mapsCallsCap', undefined, fallbackBudget.mapsCallsCap),
    sessionCallsUsed: num(
      'sessionCallsUsed',
      'sessionDecisionsUsed',
      fallbackBudget.sessionCallsUsed,
    ),
    sessionCallsCap: num('sessionCallsCap', 'sessionDecisionsCap', fallbackBudget.sessionCallsCap),
  };
}

export function normalizeSituationBrief(
  rawBrief: unknown,
  fallbackSim: number,
): SituationBrief | null {
  if (!rawBrief || typeof rawBrief !== 'object') {
    return null;
  }
  const b = rawBrief as Partial<SituationBrief> & { generatedSim?: number };
  const generatedAtSim =
    typeof b.generatedAtSim === 'number'
      ? b.generatedAtSim
      : typeof b.generatedSim === 'number'
        ? b.generatedSim
        : fallbackSim;
  const source = b.source === 'gemini-4-hydrogen' ? 'gemini-4-hydrogen' : 'template';
  return {
    headline: typeof b.headline === 'string' ? b.headline : '',
    bullets: Array.isArray(b.bullets) ? b.bullets : [],
    risks: Array.isArray(b.risks) ? b.risks : [],
    nextActions: Array.isArray(b.nextActions) ? b.nextActions : [],
    generatedAtSim,
    source,
  };
}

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
  if (
    rec['weatherObs'] &&
    typeof rec['weatherObs'] === 'object' &&
    !Array.isArray(rec['weatherObs'])
  ) {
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
      const loc = (meta?.['loc'] as WeatherCellObs['loc'] | undefined) ??
        (obs['loc'] as WeatherCellObs['loc'] | undefined) ?? { lat: 17.385, lng: 78.4867 };
      const hourlyRainMm = Array.isArray(obs['hourlyRainMm'])
        ? (obs['hourlyRainMm'] as number[])
        : Array.isArray(obs['hourlyForecast'])
          ? (obs['hourlyForecast'] as Array<Record<string, unknown>>).map((h) =>
              typeof h['rainMmH'] === 'number' ? h['rainMmH'] : 0,
            )
          : undefined;
      return {
        cellId,
        name:
          (typeof meta?.['name'] === 'string' ? meta['name'] : undefined) ??
          (typeof obs['name'] === 'string' ? obs['name'] : undefined) ??
          cellId,
        loc,
        rainMmH: typeof obs['rainMmH'] === 'number' ? obs['rainMmH'] : 0,
        windKph: typeof obs['windKph'] === 'number' ? obs['windKph'] : 0,
        ...(hourlyRainMm && hourlyRainMm.length > 0 ? { hourlyRainMm } : {}),
        ...(typeof obs['stale'] === 'boolean' ? { stale: obs['stale'] } : {}),
      };
    });
  } else if (Array.isArray(rec['weatherCells'])) {
    weatherCells = rec['weatherCells'] as WeatherCellObs[];
  }

  const rawRoutes = Array.isArray(rec['routes'])
    ? (rec['routes'] as Array<Record<string, unknown>>)
    : [];
  const routes: RoutePlan[] = rawRoutes.map((route) => {
    const rawPoly = route['polyline'];
    const polyline: LatLng[] = Array.isArray(rawPoly)
      ? (rawPoly as LatLng[])
      : typeof rawPoly === 'string' && rawPoly.length > 0
        ? decodePolyline(rawPoly)
        : [];
    return {
      ...(route as unknown as RoutePlan),
      polyline,
    };
  });

  const budget = normalizeBudgetSnapshot(rec['budget'], fallbackBudget);

  let riverObs: RiverObs | null = (rec['riverObs'] as RiverObs | null | undefined) ?? null;
  if (riverObs && typeof riverObs === 'object') {
    const rRec = riverObs as unknown as Record<string, unknown>;
    if (!Array.isArray(rRec['dailyRatios']) && Array.isArray(rRec['dailySeries'])) {
      const baseline =
        typeof rRec['baselineMedianM3s'] === 'number' && rRec['baselineMedianM3s'] > 0
          ? rRec['baselineMedianM3s']
          : 18.5;
      const dailyRatios = (rRec['dailySeries'] as Array<Record<string, unknown>>).map((d) =>
        typeof d['dischargeM3s'] === 'number'
          ? Number((d['dischargeM3s'] / baseline).toFixed(2))
          : 0,
      );
      riverObs = {
        ...riverObs,
        dailyRatios,
      };
    }
  }

  return {
    ...(raw as WorldSnapshot),
    scenarioId: typeof rec['scenarioId'] === 'string' ? rec['scenarioId'] : 'cloudburst',
    simTime,
    running,
    vehicles,
    routes,
    weatherCells,
    riverObs,
    brief: normalizeSituationBrief(rec['brief'], simTime),
    budget,
  };
}
