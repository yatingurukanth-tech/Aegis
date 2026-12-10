import type {
  RainTrend,
  ReliefRequest,
  RiverObs,
  StormPhase,
  WeatherCellObs,
} from '../schemas/domain.js';
import { mulberry32 } from '../world/prng.js';

export interface ScenarioScriptedEvent {
  id: string;
  atSimS: number;
  kind: 'relief_request';
  request: Omit<ReliefRequest, 'createdSim'>;
}

export interface ScenarioScript {
  id: string;
  name: string;
  description: string;
  durationSimS: number;
  weatherAt: (
    simTimeS: number,
    cellId: string,
    seed: number,
    rainOverrideMmH: number | null,
  ) => WeatherCellObs;
  riverAt: (simTimeS: number) => RiverObs;
  stormPhaseAt: (simTimeS: number) => StormPhase;
  events: readonly ScenarioScriptedEvent[];
}

interface Keyframe {
  t: number;
  val: number;
}

function interpolateKeyframes(frames: readonly Keyframe[], t: number): number {
  const first = frames[0];
  const last = frames[frames.length - 1];
  if (first === undefined || last === undefined) return 0;
  if (t <= first.t) return first.val;
  if (t >= last.t) return last.val;

  for (let i = 0; i < frames.length - 1; i += 1) {
    const a = frames[i];
    const b = frames[i + 1];
    if (a !== undefined && b !== undefined && t >= a.t && t <= b.t) {
      const span = b.t - a.t;
      const ratio = span <= 0 ? 0 : (t - a.t) / span;
      return a.val + (b.val - a.val) * ratio;
    }
  }
  return last.val;
}

const RAIN_KEYFRAMES: readonly Keyframe[] = [
  { t: 0, val: 1 },
  { t: 600, val: 12 },
  { t: 1200, val: 35 },
  { t: 1800, val: 62 },
  { t: 2700, val: 15 },
  { t: 3600, val: 4 },
];

const RIVER_RATIO_KEYFRAMES: readonly Keyframe[] = [
  { t: 0, val: 1.0 },
  { t: 900, val: 1.6 },
  { t: 1440, val: 3.4 },
  { t: 1800, val: 5.8 },
  { t: 2100, val: 8.0 },
  { t: 2700, val: 4.5 },
  { t: 3600, val: 1.4 },
];

const CELL_FACTOR: Record<string, number> = {
  'cell-centre': 1.0,
  'cell-west': 0.95,
  'cell-north': 0.72, // Keeps Begumpet around ~18 mm/h rising during build-up
  'cell-east': 0.88,
};

function computeRainTrend(simTimeS: number): RainTrend {
  if (simTimeS < 1680) return 'rising';
  if (simTimeS <= 1980) return 'steady';
  return 'falling';
}

export const CLOUDBURST_SCENARIO: ScenarioScript = {
  id: 'cloudburst',
  name: 'Hyderabad Cloudburst (60 min)',
  description:
    'Deterministic 60 sim-min monsoon cloudburst peaking at 62 mm/h (t30) with Musi river surge (ratio 8.0 at t35), Central depot water shortfall, Musi corridor reroute, and Begumpet borderline override.',
  durationSimS: 3600,
  stormPhaseAt(simTimeS: number): StormPhase {
    if (simTimeS < 300) return 'calm';
    if (simTimeS < 1500) return 'building';
    if (simTimeS <= 2200) return 'peak';
    return 'receding';
  },
  weatherAt(
    simTimeS: number,
    cellId: string,
    seed: number,
    rainOverrideMmH: number | null,
  ): WeatherCellObs {
    const baseRain = interpolateKeyframes(RAIN_KEYFRAMES, simTimeS);
    const factor = CELL_FACTOR[cellId] ?? 1.0;
    const rng = mulberry32(seed ^ Math.floor(simTimeS / 60));
    const jitter = 0.96 + rng() * 0.08;

    const rainMmH =
      rainOverrideMmH !== null
        ? Math.max(0, Number(rainOverrideMmH.toFixed(1)))
        : Math.max(0, Number((baseRain * factor * jitter).toFixed(1)));

    const rainNext3hMm = Number((rainMmH * 1.85).toFixed(1));
    const rain24hMm = Number(
      (22 + Math.min(180, (simTimeS / 3600) * 125 * factor)).toFixed(1),
    );
    const windKph = Number((12 + rainMmH * 0.45).toFixed(1));

    return {
      cellId,
      rainMmH,
      rainNext3hMm,
      rain24hMm,
      windKph,
      windGustsKph: Number((windKph * 1.35).toFixed(1)),
      rainTrend: computeRainTrend(simTimeS),
      observedAt: new Date(simTimeS * 1000).toISOString(),
    };
  },
  riverAt(simTimeS: number): RiverObs {
    const ratio = Number(interpolateKeyframes(RIVER_RATIO_KEYFRAMES, simTimeS).toFixed(2));
    const baselineMedianM3s = 18.5;
    return {
      stationId: 'musi-puranapul-gauge',
      loc: { lat: 17.369, lng: 78.47 },
      dischargeM3s: Number((baselineMedianM3s * ratio).toFixed(1)),
      baselineMedianM3s,
      dischargeRatio: ratio,
      observedAt: new Date(simTimeS * 1000).toISOString(),
    };
  },
  events: [
    {
      id: 'cb-req-1',
      atSimS: 120,
      kind: 'relief_request',
      request: {
        id: 'req-cloudburst-1',
        campId: 'camp-malakpet',
        items: { water_l: 4000, food_kits: 100 },
        priority: 'high',
        note: 'Malakpet camp water & food resupply (Central depot low on water)',
        status: 'pending',
      },
    },
    {
      id: 'cb-req-2',
      atSimS: 720,
      kind: 'relief_request',
      request: {
        id: 'req-cloudburst-2',
        campId: 'camp-mehdipatnam',
        items: { water_l: 2500, med_kits: 80 },
        priority: 'high',
        note: 'Mehdipatnam medical & water convoy across Musi corridor',
        status: 'pending',
      },
    },
    {
      id: 'cb-req-3',
      atSimS: 1560,
      kind: 'relief_request',
      request: {
        id: 'req-cloudburst-3',
        campId: 'camp-kukatpally',
        items: { food_kits: 150, generators: 2 },
        priority: 'critical',
        note: 'Kukatpally camp emergency power & rations during storm peak',
        status: 'pending',
      },
    },
  ],
};

export const SCENARIOS: Record<string, ScenarioScript> = {
  cloudburst: CLOUDBURST_SCENARIO,
};

export function getScenario(id: string | undefined): ScenarioScript {
  if (id !== undefined && id in SCENARIOS) {
    const found = SCENARIOS[id];
    if (found !== undefined) return found;
  }
  return CLOUDBURST_SCENARIO;
}
