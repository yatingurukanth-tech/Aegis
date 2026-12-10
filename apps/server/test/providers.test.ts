import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { ProviderError } from '../src/infra/index.js';
import { ClefClient } from '../src/providers/clef.js';
import { GeminiDecisionClient } from '../src/providers/gemini-decision.js';
import {
  DEFAULT_FLOOD_STATIONS,
  DEFAULT_WEATHER_CELLS,
  OPENMETEO_ATTRIBUTION,
  OpenMeteoClient,
} from '../src/providers/openmeteo.js';

interface OpenMeteoFixture {
  forecast: unknown[];
  flood: unknown[];
}

function loadOpenMeteoFixture(): OpenMeteoFixture {
  const path = fileURLToPath(
    new URL('../../../packages/core/test/fixtures/openmeteo-sample.json', import.meta.url),
  );
  return JSON.parse(readFileSync(path, 'utf8')) as OpenMeteoFixture;
}

describe('OpenMeteoClient', () => {
  it('parses 4-cell forecast and 2-station GloFAS flood ratio from probed fixtures', async () => {
    const fixture = loadOpenMeteoFixture();
    const fetchMock = vi.fn((input: Parameters<typeof fetch>[0]) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('flood-api')) {
        return Promise.resolve(new Response(JSON.stringify(fixture.flood), { status: 200 }));
      }
      return Promise.resolve(new Response(JSON.stringify(fixture.forecast), { status: 200 }));
    }) as unknown as typeof fetch;

    const client = new OpenMeteoClient({ fetchFn: fetchMock });
    const forecast = await client.getForecast(DEFAULT_WEATHER_CELLS);
    const flood = await client.getFlood(DEFAULT_FLOOD_STATIONS);

    expect(OPENMETEO_ATTRIBUTION).toBe('Weather data by Open-Meteo.com');
    expect(forecast).toHaveLength(4);
    expect(forecast[0]?.cellId).toBe('cell-north');
    expect(forecast[0]?.stale).toBe(false);
    expect(forecast[0]?.hourlyForecast?.length).toBeGreaterThan(0);

    expect(flood).toHaveLength(2);
    expect(flood[0]?.stationId).toBe('musi-puranapul');
    expect(flood[0]?.baselineMedianM3s).toBeGreaterThan(0);
    expect(flood[0]?.dischargeRatio).toBeGreaterThan(0);
    expect(flood[0]?.stale).toBe(false);
  });

  it('deduplicates concurrent in-flight requests and serves SWR stale cache on upstream failure', async () => {
    const fixture = loadOpenMeteoFixture();
    let nowMs = 1_000_000;
    let shouldFail = false;

    const fetchMock = vi.fn(() => {
      if (shouldFail) {
        return Promise.resolve(new Response(JSON.stringify({ error: 'down' }), { status: 503 }));
      }
      return Promise.resolve(new Response(JSON.stringify(fixture.forecast), { status: 200 }));
    }) as unknown as typeof fetch;

    const client = new OpenMeteoClient({
      fetchFn: fetchMock,
      now: () => nowMs,
      forecastTtlMs: 10 * 60 * 1000,
      staleMaxAgeMs: 6 * 60 * 60 * 1000,
    });

    // Concurrent calls -> 1 fetch
    const [a, b] = await Promise.all([client.getForecast(), client.getForecast()]);
    expect(a).toEqual(b);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Within TTL -> cached
    nowMs += 5 * 60 * 1000;
    await client.getForecast();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Past TTL + upstream fails -> returns stale: true
    nowMs += 10 * 60 * 1000;
    shouldFail = true;
    const staleObs = await client.getForecast();
    expect(staleObs[0]?.stale).toBe(true);
  });
});

describe('ClefClient', () => {
  const sampleQuestions = {
    musi__danger: {
      type: 'score' as const,
      instructions: 'Assess flood danger',
      criteria: ['Normal', 'Watch', 'Warning', 'Severe', 'Critical'],
    },
    musi__closure: {
      type: 'noul' as const,
      instructions: 'Close corridor?',
    },
    storm_phase: {
      type: 'choice' as const,
      instructions: 'Storm phase',
      criteria: { calm: 'calm', building: 'building', peak: 'peak', receding: 'receding' },
    },
  };

  it('unwraps REST result envelope and normalizes noul, choice, and weighted score', async () => {
    const fetchMock = vi.fn(() => {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            success: true,
            result: {
              answers: {
                musi__danger: {
                  type: 'score',
                  score: 'level_3',
                  probabilities: [0, 0.1, 0.2, 0.7, 0],
                  confidence: 0.7,
                },
                musi__closure: { type: 'noul', noul: 0.85 },
                storm_phase: {
                  type: 'choice',
                  choice: 'peak',
                  probabilities: { calm: 0.05, building: 0.15, peak: 0.75, receding: 0.05 },
                  confidence: 0.75,
                },
              },
              usage: { total_input_tokens: 420 },
            },
          }),
          { status: 200 },
        ),
      );
    }) as unknown as typeof fetch;

    const client = new ClefClient({
      accountId: 'acc-test',
      apiToken: 'tok-test',
      fetchFn: fetchMock,
    });

    const res = await client.run({
      model: 'clef-flash',
      state: { zones: [] },
      questions: sampleQuestions,
    });

    expect(res.model).toBe('clef-flash');
    expect(res.usage.inputTokens).toBe(420);
    expect(res.answers.musi__closure).toEqual({ type: 'noul', p: 0.85, confidence: 0.85 });
    expect(res.answers.storm_phase).toMatchObject({
      type: 'choice',
      top: 'peak',
      confidence: 0.75,
    });
    expect(res.answers.musi__danger).toMatchObject({ type: 'score', level: 2.6, confidence: 0.7 });
  });

  it('maps 401/429/schema errors to ProviderError', async () => {
    const authFailFetch = vi.fn(() =>
      Promise.resolve(new Response(JSON.stringify({ success: false }), { status: 401 })),
    ) as unknown as typeof fetch;

    const clientAuth = new ClefClient({
      accountId: 'acc',
      apiToken: 'bad',
      fetchFn: authFailFetch,
    });

    await expect(
      clientAuth.run({
        model: 'clef-flash',
        state: {},
        questions: { q: sampleQuestions.musi__closure },
      }),
    ).rejects.toMatchObject({
      code: 'auth',
      provider: 'clef-flash',
    } satisfies Partial<ProviderError>);

    const schemaFailFetch = vi.fn(() =>
      Promise.resolve(new Response(JSON.stringify({ result: { bad: true } }), { status: 200 })),
    ) as unknown as typeof fetch;

    const clientSchema = new ClefClient({
      accountId: 'acc',
      apiToken: 'ok',
      fetchFn: schemaFailFetch,
    });

    await expect(
      clientSchema.run({
        model: 'clef',
        state: {},
        questions: { q: sampleQuestions.musi__closure },
      }),
    ).rejects.toMatchObject({ code: 'schema', provider: 'clef' } satisfies Partial<ProviderError>);

    const badChoiceFetch = vi.fn(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            success: true,
            result: {
              answers: {
                storm_phase: { type: 'choice', choice: 'hallucinated_option', confidence: 0.9 },
              },
            },
          }),
          { status: 200 },
        ),
      ),
    ) as unknown as typeof fetch;

    const clientBadChoice = new ClefClient({
      accountId: 'acc',
      apiToken: 'ok',
      fetchFn: badChoiceFetch,
    });

    await expect(
      clientBadChoice.run({
        model: 'clef',
        state: {},
        questions: { storm_phase: sampleQuestions.storm_phase },
      }),
    ).rejects.toMatchObject({ code: 'schema', provider: 'clef' } satisfies Partial<ProviderError>);
  });
});

describe('GeminiDecisionClient', () => {
  it('normalizes level_N score probabilities and usageMetadata', async () => {
    const fetchMock = vi.fn(() => {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            answers: {
              musi__danger: {
                type: 'score',
                score: 'level_3',
                probabilities: {
                  level_0: 0.0,
                  level_1: 0.05,
                  level_2: 0.15,
                  level_3: 0.72,
                  level_4: 0.08,
                },
                confidence: 0.72,
              },
            },
            usageMetadata: { promptTokenCount: 140, candidatesTokenCount: 0, totalTokenCount: 140 },
          }),
          { status: 200 },
        ),
      );
    }) as unknown as typeof fetch;

    const client = new GeminiDecisionClient({
      apiKey: 'gem-test',
      fetchFn: fetchMock,
    });

    const res = await client.run({
      state: { zones: [] },
      questions: {
        musi__danger: {
          type: 'score',
          instructions: 'Assess flood danger',
          criteria: ['Normal', 'Watch', 'Warning', 'Severe', 'Critical'],
        },
      },
    });

    expect(res.usage.inputTokens).toBe(140);
    expect(res.answers.musi__danger).toMatchObject({
      type: 'score',
      confidence: 0.72,
    });
  });
});
