import {
  collectSecretValues,
  createCallBudget,
  DEFAULT_MAX_PROBE_CALLS,
  isMainModule,
  loadEnv,
  logStructured,
  type ProbeEndpointResult,
} from './common.js';
import { runClefProbe } from './probe-clef.js';
import { runGeminiProbe } from './probe-gemini.js';
import { runMapsProbe } from './probe-maps.js';
import { runOpenMeteoProbe } from './probe-openmeteo.js';

export interface ProbeAllSummary {
  totalCallsMade: number;
  maxCalls: number;
  counts: {
    ok: number;
    skipped: number;
    error: number;
  };
  results: ProbeEndpointResult[];
}

export async function runAllProbes(
  maxCalls: number = DEFAULT_MAX_PROBE_CALLS,
): Promise<ProbeAllSummary> {
  const env = loadEnv();
  const secretValues = collectSecretValues(env);
  const budget = createCallBudget(maxCalls);

  const hasClef = Boolean(env.CLOUDFLARE_ACCOUNT_ID?.trim() && env.CLOUDFLARE_API_TOKEN?.trim());
  const hasGemini = Boolean(env.GEMINI_API_KEY?.trim());
  const hasMaps = Boolean(env.MAPS_API_KEY?.trim());
  const hasAnyKey = hasClef || hasGemini || hasMaps;

  logStructured('INFO', 'probe.run_all.start', {
    maxCalls,
    keysConfigured: {
      cloudflare: hasClef,
      gemini: hasGemini,
      maps: hasMaps,
    },
  });

  const results: ProbeEndpointResult[] = [];

  // Run keyed probes first when configured so call budget prioritizes verified key checks,
  // then run Open-Meteo and OSRM checks with remaining budget (always <= maxCalls).
  results.push(...(await runClefProbe({ budget, env })));
  results.push(...(await runGeminiProbe({ budget, env })));
  results.push(
    ...(await runMapsProbe({
      budget,
      env,
      includeOsrm: !hasAnyKey || budget.maxCalls - budget.usedCalls > 2,
    })),
  );
  results.push(
    ...(await runOpenMeteoProbe({
      budget,
      includeArchive: !hasAnyKey,
      secretValues,
    })),
  );

  const counts = {
    ok: results.filter((r) => r.status === 'ok').length,
    skipped: results.filter((r) => r.status === 'skipped').length,
    error: results.filter((r) => r.status === 'error').length,
  };

  const summary: ProbeAllSummary = {
    totalCallsMade: budget.usedCalls,
    maxCalls: budget.maxCalls,
    counts,
    results,
  };

  logStructured(
    'INFO',
    'probe.run_all.summary',
    {
      totalCallsMade: summary.totalCallsMade,
      maxCalls: summary.maxCalls,
      counts: summary.counts,
      results: summary.results,
    },
    secretValues,
  );

  return summary;
}

if (isMainModule(import.meta.url)) {
  void runAllProbes().catch((err: unknown) => {
    const reason = err instanceof Error ? err.message : 'Unexpected probe runner error';
    logStructured('ERROR', 'probe.run_all.unexpected_error', { reason });
    process.exitCode = 1;
  });
}
