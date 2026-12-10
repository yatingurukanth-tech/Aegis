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

const DECISION_INPUT = JSON.stringify({
  policy:
    'Assess flood danger for road corridors in Hyderabad, India. Levels: 0 Normal, 1 Watch, 2 Warning, 3 Severe, 4 Critical.',
  zone: {
    id: 'musi-puranapul',
    kind: 'river',
    rain_mm_h: 42,
    rain_24h_mm: 131,
    river_ratio: 4.2,
    rain_trend: 'rising',
  },
});

const DECISION_QUESTIONS = {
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
    instructions: 'Classify the current storm phase.',
    criteria: {
      calm: 'Minimal rainfall',
      building: 'Increasing rainfall and river flow',
      peak: 'Severe or critical intensity',
      receding: 'Rainfall dropping after peak',
    },
  },
};

const HYDROGEN_SCHEMA = {
  type: 'object',
  properties: {
    headline: { type: 'string' },
    bullets: { type: 'array', items: { type: 'string' } },
    risks: { type: 'array', items: { type: 'string' } },
    nextActions: { type: 'array', items: { type: 'string' } },
  },
  required: ['headline', 'bullets', 'risks', 'nextActions'],
};

export interface GeminiProbeOptions {
  budget?: CallBudget;
  env?: Record<string, string | undefined>;
}

export async function runGeminiProbe(
  options: GeminiProbeOptions = {},
): Promise<ProbeEndpointResult[]> {
  const env = options.env ?? loadEnv();
  const budget = options.budget ?? createCallBudget(6);
  const secretValues = collectSecretValues(env);
  const apiKey = env.GEMINI_API_KEY?.trim() ?? '';

  if (apiKey.length === 0) {
    const reason = 'GEMINI_API_KEY is not set';
    logStructured('INFO', 'probe.gemini.skipped', { reason });
    return [
      {
        provider: 'gemini',
        endpoint: 'v1beta/decisions (gemini-decision-1)',
        status: 'skipped',
        reason,
      },
      {
        provider: 'gemini',
        endpoint: 'v1beta/interactions (gemini-4-hydrogen)',
        status: 'skipped',
        reason,
      },
    ];
  }

  const results: ProbeEndpointResult[] = [];
  const fixturePayload: Record<string, unknown> = {
    probedAt: new Date().toISOString(),
    responses: {},
  };
  let anySuccess = false;

  if (consumeCallBudget(budget, 1)) {
    const res = await fetchJsonProbe(
      'https://generativelanguage.googleapis.com/v1beta/decisions',
      {
        method: 'POST',
        headers: {
          'x-goog-api-key': apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'gemini-decision-1',
          input: DECISION_INPUT,
          questions: DECISION_QUESTIONS,
        }),
      },
      15_000,
    );

    if (res.ok && res.body !== null) {
      anySuccess = true;
      (fixturePayload.responses as Record<string, unknown>).decisions = res.body;
      results.push({
        provider: 'gemini',
        endpoint: 'v1beta/decisions (gemini-decision-1)',
        status: 'ok',
        httpStatus: res.status,
        latencyMs: res.latencyMs,
      });
      logStructured('INFO', 'probe.gemini.decisions.ok', {
        httpStatus: res.status,
        latencyMs: res.latencyMs,
      });
    } else {
      const reason = res.errorMessage ?? `HTTP ${String(res.status)} ${res.statusText}`;
      results.push({
        provider: 'gemini',
        endpoint: 'v1beta/decisions (gemini-decision-1)',
        status: 'error',
        httpStatus: res.status,
        latencyMs: res.latencyMs,
        reason,
      });
      logStructured(
        'WARNING',
        'probe.gemini.decisions.failed',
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
      provider: 'gemini',
      endpoint: 'v1beta/decisions (gemini-decision-1)',
      status: 'skipped',
      reason: 'Probe call budget exhausted',
    });
  }

  if (consumeCallBudget(budget, 1)) {
    const res = await fetchJsonProbe(
      'https://generativelanguage.googleapis.com/v1beta/interactions',
      {
        method: 'POST',
        headers: {
          'x-goog-api-key': apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'gemini-4-hydrogen',
          input:
            'Produce a concise flood emergency logistics situation brief for Hyderabad: Musi Puranapul is at Severe danger (42 mm/h rain, river ratio 4.2), 1 relief convoy rerouting.',
          generation_config: {
            thinking_level: 'low',
          },
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: HYDROGEN_SCHEMA,
          },
        }),
      },
      15_000,
    );

    if (res.ok && res.body !== null) {
      anySuccess = true;
      (fixturePayload.responses as Record<string, unknown>).hydrogen = res.body;
      results.push({
        provider: 'gemini',
        endpoint: 'v1beta/interactions (gemini-4-hydrogen)',
        status: 'ok',
        httpStatus: res.status,
        latencyMs: res.latencyMs,
      });
      logStructured('INFO', 'probe.gemini.hydrogen.ok', {
        httpStatus: res.status,
        latencyMs: res.latencyMs,
      });
    } else {
      const reason = res.errorMessage ?? `HTTP ${String(res.status)} ${res.statusText}`;
      results.push({
        provider: 'gemini',
        endpoint: 'v1beta/interactions (gemini-4-hydrogen)',
        status: 'error',
        httpStatus: res.status,
        latencyMs: res.latencyMs,
        reason,
      });
      logStructured(
        'WARNING',
        'probe.gemini.hydrogen.failed',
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
      provider: 'gemini',
      endpoint: 'v1beta/interactions (gemini-4-hydrogen)',
      status: 'skipped',
      reason: 'Probe call budget exhausted',
    });
  }

  if (anySuccess) {
    try {
      const written = writeSanitizedFixture('gemini-sample.json', fixturePayload, secretValues);
      for (const r of results) {
        if (r.status === 'ok') {
          r.fixtureFile = 'packages/core/test/fixtures/gemini-sample.json';
          r.fixtureBytes = written.bytes;
        }
      }
      logStructured('INFO', 'probe.gemini.fixture_written', {
        fixtureFile: 'packages/core/test/fixtures/gemini-sample.json',
        bytes: written.bytes,
        totalFixturesBytes: written.totalBytes,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to write fixture';
      logStructured('WARNING', 'probe.gemini.fixture_error', { reason: message });
    }
  }

  return results;
}

if (isMainModule(import.meta.url)) {
  void runGeminiProbe().then((results) => {
    logStructured('INFO', 'probe.gemini.done', { results });
  });
}
