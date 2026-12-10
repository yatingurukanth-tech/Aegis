import {
  type CallBudget,
  collectSecretValues,
  consumeCallBudget,
  createCallBudget,
  fetchJsonProbe,
  isMainModule,
  loadEnv,
  logStructured,
  type ProbeEndpointResult,
  writeSanitizedFixture,
} from './common.js';

const SAMPLE_ORIGIN = { id: 'dep-central-bolarum', lat: 17.47, lng: 78.51 };
const SAMPLE_DEST = { id: 'camp-mehdipatnam', lat: 17.395, lng: 78.43 };

export interface MapsProbeOptions {
  budget?: CallBudget;
  env?: Record<string, string | undefined>;
  includeOsrm?: boolean;
}

export async function runMapsProbe(options: MapsProbeOptions = {}): Promise<ProbeEndpointResult[]> {
  const env = options.env ?? loadEnv();
  const budget = options.budget ?? createCallBudget(6);
  const includeOsrm = options.includeOsrm ?? true;
  const secretValues = collectSecretValues(env);
  const mapsKey = env.MAPS_API_KEY?.trim() ?? '';

  const results: ProbeEndpointResult[] = [];
  const fixturePayload: Record<string, unknown> = {
    probedAt: new Date().toISOString(),
    origin: SAMPLE_ORIGIN,
    destination: SAMPLE_DEST,
    responses: {},
  };
  let anySuccess = false;

  if (mapsKey.length === 0) {
    const reason = 'MAPS_API_KEY is not set';
    logStructured('INFO', 'probe.maps.google_routes.skipped', { reason });
    results.push({
      provider: 'maps',
      endpoint: 'routes.googleapis.com/directions/v2:computeRoutes',
      status: 'skipped',
      reason,
    });
  } else if (consumeCallBudget(budget, 1)) {
    const res = await fetchJsonProbe(
      'https://routes.googleapis.com/directions/v2:computeRoutes',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': mapsKey,
          'X-Goog-FieldMask':
            'routes.duration,routes.distanceMeters,routes.polyline.encodedPolyline,routes.routeLabels',
        },
        body: JSON.stringify({
          origin: {
            location: {
              latLng: { latitude: SAMPLE_ORIGIN.lat, longitude: SAMPLE_ORIGIN.lng },
            },
          },
          destination: {
            location: {
              latLng: { latitude: SAMPLE_DEST.lat, longitude: SAMPLE_DEST.lng },
            },
          },
          travelMode: 'DRIVE',
          routingPreference: 'TRAFFIC_AWARE',
          computeAlternativeRoutes: true,
        }),
      },
      15_000,
    );

    if (res.ok && res.body !== null) {
      anySuccess = true;
      (fixturePayload.responses as Record<string, unknown>).googleRoutes = res.body;
      results.push({
        provider: 'maps',
        endpoint: 'routes.googleapis.com/directions/v2:computeRoutes',
        status: 'ok',
        httpStatus: res.status,
        latencyMs: res.latencyMs,
      });
      logStructured('INFO', 'probe.maps.google_routes.ok', {
        httpStatus: res.status,
        latencyMs: res.latencyMs,
      });
    } else {
      const reason = res.errorMessage ?? `HTTP ${String(res.status)} ${res.statusText}`;
      results.push({
        provider: 'maps',
        endpoint: 'routes.googleapis.com/directions/v2:computeRoutes',
        status: 'error',
        httpStatus: res.status,
        latencyMs: res.latencyMs,
        reason,
      });
      logStructured(
        'WARNING',
        'probe.maps.google_routes.failed',
        {
          httpStatus: res.status,
          latencyMs: res.latencyMs,
          reason,
          body: res.body,
        },
        secretValues,
      );
    }
  } else {
    results.push({
      provider: 'maps',
      endpoint: 'routes.googleapis.com/directions/v2:computeRoutes',
      status: 'skipped',
      reason: 'Probe call budget exhausted',
    });
  }

  if (!includeOsrm) {
    results.push({
      provider: 'maps',
      endpoint: 'router.project-osrm.org/route/v1/driving',
      status: 'skipped',
      reason: 'OSRM probe deferred to stay within call budget',
    });
  } else if (consumeCallBudget(budget, 1)) {
    const osrmUrl =
      `https://router.project-osrm.org/route/v1/driving/` +
      `${String(SAMPLE_ORIGIN.lng)},${String(SAMPLE_ORIGIN.lat)};` +
      `${String(SAMPLE_DEST.lng)},${String(SAMPLE_DEST.lat)}` +
      `?alternatives=true&overview=full&geometries=polyline`;

    const res = await fetchJsonProbe(osrmUrl, { method: 'GET' }, 15_000);
    if (res.ok && res.body !== null) {
      anySuccess = true;
      (fixturePayload.responses as Record<string, unknown>).osrm = res.body;
      results.push({
        provider: 'maps',
        endpoint: 'router.project-osrm.org/route/v1/driving',
        status: 'ok',
        httpStatus: res.status,
        latencyMs: res.latencyMs,
      });
      logStructured('INFO', 'probe.maps.osrm.ok', {
        httpStatus: res.status,
        latencyMs: res.latencyMs,
      });
    } else {
      const reason = res.errorMessage ?? `HTTP ${String(res.status)} ${res.statusText}`;
      results.push({
        provider: 'maps',
        endpoint: 'router.project-osrm.org/route/v1/driving',
        status: 'error',
        httpStatus: res.status,
        latencyMs: res.latencyMs,
        reason,
      });
      logStructured('WARNING', 'probe.maps.osrm.failed', {
        httpStatus: res.status,
        latencyMs: res.latencyMs,
        reason,
      });
    }
  } else {
    results.push({
      provider: 'maps',
      endpoint: 'router.project-osrm.org/route/v1/driving',
      status: 'skipped',
      reason: 'Probe call budget exhausted',
    });
  }

  if (anySuccess) {
    try {
      const written = writeSanitizedFixture('maps-sample.json', fixturePayload, secretValues);
      for (const r of results) {
        if (r.status === 'ok') {
          r.fixtureFile = 'packages/core/test/fixtures/maps-sample.json';
          r.fixtureBytes = written.bytes;
        }
      }
      logStructured('INFO', 'probe.maps.fixture_written', {
        fixtureFile: 'packages/core/test/fixtures/maps-sample.json',
        bytes: written.bytes,
        totalFixturesBytes: written.totalBytes,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to write fixture';
      logStructured('WARNING', 'probe.maps.fixture_error', { reason: message });
    }
  }

  return results;
}

if (isMainModule(import.meta.url)) {
  void runMapsProbe().then((results) => {
    logStructured('INFO', 'probe.maps.done', { results });
  });
}
