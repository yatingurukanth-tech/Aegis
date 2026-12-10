import {
  type CallBudget,
  consumeCallBudget,
  createCallBudget,
  fetchJsonProbe,
  isMainModule,
  logStructured,
  type ProbeEndpointResult,
  writeSanitizedFixture,
} from './common.js';

const WEATHER_CELLS = [
  { id: 'north', lat: 17.48, lng: 78.46 },
  { id: 'centre', lat: 17.385, lng: 78.4867 },
  { id: 'west', lat: 17.42, lng: 78.35 },
  { id: 'east', lat: 17.4, lng: 78.56 },
] as const;

const FLOOD_POINTS = [
  { id: 'musi-puranapul', lat: 17.369, lng: 78.47 },
  { id: 'musi-chaderghat', lat: 17.3805, lng: 78.4985 },
] as const;

export function buildOpenMeteoUrls(): {
  forecastUrl: string;
  floodUrl: string;
  archiveUrl: string;
} {
  const latList = WEATHER_CELLS.map((c) => String(c.lat)).join(',');
  const lngList = WEATHER_CELLS.map((c) => String(c.lng)).join(',');

  const forecastUrl =
    `https://api.open-meteo.com/v1/forecast` +
    `?latitude=${latList}` +
    `&longitude=${lngList}` +
    `&current=precipitation,wind_speed_10m,wind_gusts_10m` +
    `&hourly=precipitation,precipitation_probability,wind_speed_10m` +
    `&past_days=1&forecast_days=2&timezone=Asia%2FKolkata`;

  const floodLatList = FLOOD_POINTS.map((p) => String(p.lat)).join(',');
  const floodLngList = FLOOD_POINTS.map((p) => String(p.lng)).join(',');
  const floodUrl =
    `https://flood-api.open-meteo.com/v1/flood` +
    `?latitude=${floodLatList}` +
    `&longitude=${floodLngList}` +
    `&daily=river_discharge&past_days=60&forecast_days=7`;

  const archiveUrl =
    `https://archive-api.open-meteo.com/v1/archive` +
    `?latitude=17.385&longitude=78.4867` +
    `&start_date=2020-10-13&end_date=2020-10-14` +
    `&hourly=precipitation&timezone=Asia%2FKolkata`;

  return { forecastUrl, floodUrl, archiveUrl };
}

function compactSeriesBlock(block: unknown, maxSlice: number = 12): unknown {
  if (Array.isArray(block)) {
    return block.map((item) => compactSeriesBlock(item, maxSlice));
  }
  if (block === null || typeof block !== 'object') {
    return block;
  }

  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(block)) {
    if ((key === 'hourly' || key === 'daily') && value !== null && typeof value === 'object') {
      const seriesOut: Record<string, unknown> = {};
      for (const [seriesKey, seriesVal] of Object.entries(value as Record<string, unknown>)) {
        if (Array.isArray(seriesVal) && seriesVal.length > maxSlice) {
          seriesOut[seriesKey] = seriesVal.slice(0, maxSlice);
          seriesOut[`${seriesKey}_total_count`] = seriesVal.length;
        } else {
          seriesOut[seriesKey] = seriesVal;
        }
      }
      out[key] = seriesOut;
    } else {
      out[key] = value;
    }
  }
  return out;
}

export interface OpenMeteoProbeOptions {
  budget?: CallBudget;
  includeArchive?: boolean;
  secretValues?: readonly string[];
}

export async function runOpenMeteoProbe(
  options: OpenMeteoProbeOptions = {},
): Promise<ProbeEndpointResult[]> {
  const budget = options.budget ?? createCallBudget(6);
  const includeArchive = options.includeArchive ?? true;
  const secretValues = options.secretValues ?? [];
  const { forecastUrl, floodUrl, archiveUrl } = buildOpenMeteoUrls();

  const results: ProbeEndpointResult[] = [];
  const fixturePayload: Record<string, unknown> = {
    probedAt: new Date().toISOString(),
    cells: WEATHER_CELLS,
    floodPoints: FLOOD_POINTS,
  };

  const targets: { key: 'forecast' | 'flood' | 'archive'; url: string; enabled: boolean }[] = [
    { key: 'forecast', url: forecastUrl, enabled: true },
    { key: 'flood', url: floodUrl, enabled: true },
    { key: 'archive', url: archiveUrl, enabled: includeArchive },
  ];

  let anySuccess = false;

  for (const target of targets) {
    if (!target.enabled) {
      results.push({
        provider: 'openmeteo',
        endpoint: target.key,
        status: 'skipped',
        reason: 'Archive probe deferred to stay within call budget',
      });
      continue;
    }

    if (!consumeCallBudget(budget, 1)) {
      results.push({
        provider: 'openmeteo',
        endpoint: target.key,
        status: 'skipped',
        reason: 'Probe call budget exhausted',
      });
      logStructured('WARNING', 'probe.openmeteo.skipped', {
        endpoint: target.key,
        reason: 'Probe call budget exhausted',
      });
      continue;
    }

    const res = await fetchJsonProbe(target.url, { method: 'GET' }, 15_000);
    if (res.ok && res.body !== null && typeof res.body === 'object') {
      anySuccess = true;
      fixturePayload[target.key] = compactSeriesBlock(res.body, 16);
      results.push({
        provider: 'openmeteo',
        endpoint: target.key,
        status: 'ok',
        httpStatus: res.status,
        latencyMs: res.latencyMs,
      });
      logStructured('INFO', 'probe.openmeteo.ok', {
        endpoint: target.key,
        httpStatus: res.status,
        latencyMs: res.latencyMs,
      });
    } else {
      const reason = res.errorMessage ?? `HTTP ${String(res.status)} ${res.statusText}`;
      results.push({
        provider: 'openmeteo',
        endpoint: target.key,
        status: 'error',
        httpStatus: res.status,
        latencyMs: res.latencyMs,
        reason,
      });
      logStructured('WARNING', 'probe.openmeteo.failed', {
        endpoint: target.key,
        httpStatus: res.status,
        latencyMs: res.latencyMs,
        reason,
      });
    }
  }

  if (anySuccess) {
    try {
      const written = writeSanitizedFixture('openmeteo-sample.json', fixturePayload, secretValues);
      for (const r of results) {
        if (r.status === 'ok') {
          r.fixtureFile = 'packages/core/test/fixtures/openmeteo-sample.json';
          r.fixtureBytes = written.bytes;
        }
      }
      logStructured('INFO', 'probe.openmeteo.fixture_written', {
        fixtureFile: 'packages/core/test/fixtures/openmeteo-sample.json',
        bytes: written.bytes,
        totalFixturesBytes: written.totalBytes,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to write fixture';
      logStructured('WARNING', 'probe.openmeteo.fixture_error', { reason: message });
    }
  }

  return results;
}

if (isMainModule(import.meta.url)) {
  void runOpenMeteoProbe().then((results) => {
    logStructured('INFO', 'probe.openmeteo.done', { results });
  });
}
