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

const CLEF_SAMPLE_STATE = {
  policy:
    'Assess flood danger for road corridors in Hyderabad, India. Levels: 0 Normal, 1 Watch (wet road), 2 Warning (>=15 mm/h or rising river), 3 Severe (>=30 mm/h or ratio>=6), 4 Critical (impassable).',
  zones: [
    {
      id: 'musi-puranapul',
      kind: 'river',
      rain_mm_h: 42,
      rain_next3h_mm: 96,
      rain_24h_mm: 131,
      wind_kph: 38,
      river_ratio: 4.2,
      rain_trend: 'rising',
      closed_now: false,
    },
  ],
};

const CLEF_SAMPLE_QUESTIONS = {
  musi_puranapul__danger: {
    type: 'score',
    instructions: 'Assess the flood danger level for the musi-puranapul corridor.',
    criteria: ['Normal', 'Watch', 'Warning', 'Severe', 'Critical'],
  },
  musi_puranapul__closure: {
    type: 'noul',
    instructions: 'Should relief vehicles be barred from this corridor now?',
  },
  storm_phase: {
    type: 'choice',
    instructions: 'Classify the overall storm phase for the city.',
    criteria: {
      calm: 'Minimal rainfall and normal river discharge',
      building: 'Rainfall intensity and river discharge rising',
      peak: 'Severe or critical rainfall intensity',
      receding: 'Rainfall dropping after peak',
    },
  },
};

export interface ClefProbeOptions {
  budget?: CallBudget;
  env?: Record<string, string | undefined>;
}

export async function runClefProbe(options: ClefProbeOptions = {}): Promise<ProbeEndpointResult[]> {
  const env = options.env ?? loadEnv();
  const budget = options.budget ?? createCallBudget(6);
  const secretValues = collectSecretValues(env);

  const accountId = env.CLOUDFLARE_ACCOUNT_ID?.trim() ?? '';
  const apiToken = env.CLOUDFLARE_API_TOKEN?.trim() ?? '';

  if (accountId.length === 0 || apiToken.length === 0) {
    const reason = 'CLOUDFLARE_ACCOUNT_ID or CLOUDFLARE_API_TOKEN is not set';
    logStructured('INFO', 'probe.clef.skipped', { reason });
    return [
      { provider: 'clef', endpoint: '@cf/cloudflare/clef-flash', status: 'skipped', reason },
      { provider: 'clef', endpoint: '@cf/cloudflare/clef', status: 'skipped', reason },
    ];
  }

  const models = [
    { id: '@cf/cloudflare/clef-flash', shortName: 'clef-flash' },
    { id: '@cf/cloudflare/clef', shortName: 'clef' },
  ] as const;

  const results: ProbeEndpointResult[] = [];
  const fixturePayload: Record<string, unknown> = {
    probedAt: new Date().toISOString(),
    requestSample: {
      state: CLEF_SAMPLE_STATE,
      questions: CLEF_SAMPLE_QUESTIONS,
    },
    responses: {},
  };

  let anySuccess = false;

  for (const model of models) {
    if (!consumeCallBudget(budget, 1)) {
      const reason = 'Probe call budget exhausted';
      results.push({ provider: 'clef', endpoint: model.id, status: 'skipped', reason });
      logStructured('WARNING', 'probe.clef.skipped', { model: model.id, reason });
      continue;
    }

    const url = `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${model.id}`;
    const res = await fetchJsonProbe(
      url,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: model.shortName,
          state: CLEF_SAMPLE_STATE,
          questions: CLEF_SAMPLE_QUESTIONS,
        }),
      },
      15_000,
    );

    if (res.ok && res.body !== null) {
      anySuccess = true;
      const responses = fixturePayload.responses as Record<string, unknown>;
      responses[model.shortName] = res.body;
      results.push({
        provider: 'clef',
        endpoint: model.id,
        status: 'ok',
        httpStatus: res.status,
        latencyMs: res.latencyMs,
      });
      logStructured('INFO', 'probe.clef.ok', {
        model: model.id,
        httpStatus: res.status,
        latencyMs: res.latencyMs,
      });
    } else {
      const reason = res.errorMessage ?? `HTTP ${String(res.status)} ${res.statusText}`;
      results.push({
        provider: 'clef',
        endpoint: model.id,
        status: 'error',
        httpStatus: res.status,
        latencyMs: res.latencyMs,
        reason,
      });
      logStructured(
        'WARNING',
        'probe.clef.failed',
        {
          model: model.id,
          httpStatus: res.status,
          latencyMs: res.latencyMs,
          reason,
          body: res.body,
        },
        secretValues,
      );
    }
  }

  if (anySuccess) {
    try {
      const written = writeSanitizedFixture('clef-sample.json', fixturePayload, secretValues);
      for (const r of results) {
        if (r.status === 'ok') {
          r.fixtureFile = 'packages/core/test/fixtures/clef-sample.json';
          r.fixtureBytes = written.bytes;
        }
      }
      logStructured('INFO', 'probe.clef.fixture_written', {
        fixtureFile: 'packages/core/test/fixtures/clef-sample.json',
        bytes: written.bytes,
        totalFixturesBytes: written.totalBytes,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to write fixture';
      logStructured('WARNING', 'probe.clef.fixture_error', { reason: message });
    }
  }

  return results;
}

if (isMainModule(import.meta.url)) {
  void runClefProbe().then((results) => {
    logStructured('INFO', 'probe.clef.done', { results });
  });
}
