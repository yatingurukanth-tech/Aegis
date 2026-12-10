import {
  type AgentCardState,
  type AgentEvent,
  type AppMode,
  type BudgetSnapshot,
  BudgetSnapshotSchema,
  type DecisionRecord,
  type LatLng,
  type SseEvent,
  SseEventSchema,
  type WorldSnapshot,
  WorldSnapshotSchema,
  type Zone,
  type ZoneState,
} from '../schemas/index.js';

function approxRing(center: LatLng, radiusM: number, sides = 8): LatLng[] {
  const latDegPerM = 1 / 111_320;
  const lngDegPerM = 1 / (111_320 * Math.cos((center.lat * Math.PI) / 180));
  const ring: LatLng[] = [];

  for (let i = 0; i < sides; i += 1) {
    const angle = (2 * Math.PI * i) / sides;
    ring.push({
      lat: Number((center.lat + Math.sin(angle) * radiusM * latDegPerM).toFixed(6)),
      lng: Number((center.lng + Math.cos(angle) * radiusM * lngDegPerM).toFixed(6)),
    });
  }
  return ring;
}

const MOCK_ZONES: Zone[] = [
  {
    id: 'musi-puranapul',
    name: 'Musi Puranapul Causeway',
    kind: 'river',
    center: { lat: 17.369, lng: 78.47 },
    radiusM: 500,
    polygon: approxRing({ lat: 17.369, lng: 78.47 }, 500),
    cellId: 'cell-centre',
    vulnerability: 1,
    illustrative: true,
  },
  {
    id: 'mehdipatnam-underpass',
    name: 'Mehdipatnam Underpass',
    kind: 'underpass',
    center: { lat: 17.393, lng: 78.44 },
    radiusM: 400,
    polygon: approxRing({ lat: 17.393, lng: 78.44 }, 400),
    cellId: 'cell-west',
    vulnerability: 1,
    illustrative: true,
  },
  {
    id: 'begumpet-underpass',
    name: 'Begumpet Underpass',
    kind: 'underpass',
    center: { lat: 17.441, lng: 78.464 },
    radiusM: 400,
    polygon: approxRing({ lat: 17.441, lng: 78.464 }, 400),
    cellId: 'cell-north',
    vulnerability: 1,
    illustrative: true,
  },
  {
    id: 'kukatpally-nala',
    name: 'Kukatpally Nala Crossing',
    kind: 'nala',
    center: { lat: 17.488, lng: 78.415 },
    radiusM: 600,
    polygon: approxRing({ lat: 17.488, lng: 78.415 }, 600),
    cellId: 'cell-north',
    vulnerability: 0,
    illustrative: true,
  },
];

function createDemoZoneStates(): Record<string, ZoneState> {
  return {
    'musi-puranapul': {
      zoneId: 'musi-puranapul',
      rainMmH: 38.4,
      rain3hMm: 86.2,
      rain24hMm: 124.5,
      windKph: 34.0,
      dischargeRatio: 4.8,
      danger: 3,
      dangerProbs: [0.02, 0.05, 0.14, 0.67, 0.12],
      closure: true,
      closureP: 0.86,
      rainTrend: 'rising',
      source: 'clef-flash',
      updatedSim: 1440,
    },
    'mehdipatnam-underpass': {
      zoneId: 'mehdipatnam-underpass',
      rainMmH: 24.1,
      rain3hMm: 52.0,
      rain24hMm: 81.0,
      windKph: 28.0,
      danger: 2,
      dangerProbs: [0.04, 0.16, 0.58, 0.18, 0.04],
      closure: false,
      closureP: 0.34,
      rainTrend: 'rising',
      source: 'clef-flash',
      updatedSim: 1440,
    },
    'begumpet-underpass': {
      zoneId: 'begumpet-underpass',
      rainMmH: 18.2,
      rain3hMm: 44.5,
      rain24hMm: 72.0,
      windKph: 26.0,
      danger: 2,
      dangerProbs: [0.08, 0.24, 0.44, 0.2, 0.04],
      closure: true,
      closureP: 0.61,
      rainTrend: 'rising',
      source: 'clef',
      updatedSim: 1440,
    },
    'kukatpally-nala': {
      zoneId: 'kukatpally-nala',
      rainMmH: 14.5,
      rain3hMm: 36.0,
      rain24hMm: 58.0,
      windKph: 22.0,
      danger: 1,
      dangerProbs: [0.15, 0.66, 0.15, 0.03, 0.01],
      closure: false,
      closureP: 0.12,
      rainTrend: 'steady',
      source: 'clef-flash',
      updatedSim: 1440,
    },
  };
}

function createLiveZoneStates(): Record<string, ZoneState> {
  return {
    'musi-puranapul': {
      zoneId: 'musi-puranapul',
      rainMmH: 0.4,
      rain3hMm: 1.2,
      rain24hMm: 3.5,
      windKph: 11.2,
      dischargeRatio: 1.1,
      danger: 0,
      dangerProbs: [0.92, 0.06, 0.02, 0, 0],
      closure: false,
      closureP: 0.03,
      rainTrend: 'steady',
      source: 'clef-flash',
      updatedSim: 0,
    },
    'mehdipatnam-underpass': {
      zoneId: 'mehdipatnam-underpass',
      rainMmH: 0.2,
      rain3hMm: 0.8,
      rain24hMm: 2.1,
      windKph: 10.5,
      danger: 0,
      dangerProbs: [0.94, 0.05, 0.01, 0, 0],
      closure: false,
      closureP: 0.02,
      rainTrend: 'steady',
      source: 'clef-flash',
      updatedSim: 0,
    },
    'begumpet-underpass': {
      zoneId: 'begumpet-underpass',
      rainMmH: 0.0,
      rain3hMm: 0.4,
      rain24hMm: 1.8,
      windKph: 9.8,
      danger: 0,
      dangerProbs: [0.96, 0.03, 0.01, 0, 0],
      closure: false,
      closureP: 0.01,
      rainTrend: 'steady',
      source: 'clef-flash',
      updatedSim: 0,
    },
    'kukatpally-nala': {
      zoneId: 'kukatpally-nala',
      rainMmH: 0.0,
      rain3hMm: 0.2,
      rain24hMm: 1.5,
      windKph: 9.4,
      danger: 0,
      dangerProbs: [0.97, 0.03, 0, 0, 0],
      closure: false,
      closureP: 0.01,
      rainTrend: 'steady',
      source: 'clef-flash',
      updatedSim: 0,
    },
  };
}

function createDemoDecisions(): Record<string, DecisionRecord> {
  return {
    'dec-sentinel-1': {
      id: 'dec-sentinel-1',
      purpose: 'sentinel',
      stateHash: 'sha256:sentinel-mock-1440',
      ladder: ['clef-flash'],
      provider: 'clef-flash',
      answers: {
        'musi-puranapul__danger': {
          type: 'score',
          level: 2.82,
          probs: [0.02, 0.05, 0.14, 0.67, 0.12],
          confidence: 0.79,
        },
        'musi-puranapul__closure': {
          type: 'noul',
          p: 0.86,
          confidence: 0.86,
        },
        storm_phase: {
          type: 'choice',
          top: 'building',
          probs: { calm: 0.02, building: 0.78, peak: 0.18, receding: 0.02 },
          confidence: 0.78,
        },
      },
      lowConfidence: [],
      cached: false,
      latencyMs: 142,
      usage: { inputTokens: 1180, neurons: 4.08 },
      simTime: 1440,
    },
    'dec-broker-1': {
      id: 'dec-broker-1',
      purpose: 'broker',
      stateHash: 'sha256:broker-mock-1445',
      ladder: ['clef-flash'],
      provider: 'clef-flash',
      answers: {
        plan_choice: {
          type: 'choice',
          top: 'plan_b',
          probs: { plan_a: 0.12, plan_b: 0.79, plan_c: 0.07, hold_for_clearance: 0.02 },
          confidence: 0.79,
        },
        urgency: {
          type: 'score',
          level: 2.1,
          probs: [0.05, 0.14, 0.61, 0.2],
          confidence: 0.81,
        },
      },
      lowConfidence: [],
      cached: false,
      latencyMs: 128,
      usage: { inputTokens: 920, neurons: 3.18 },
      simTime: 1445,
    },
    'dec-navigator-1': {
      id: 'dec-navigator-1',
      purpose: 'navigator',
      stateHash: 'sha256:navigator-mock-1450',
      ladder: ['clef-flash'],
      provider: 'clef-flash',
      answers: {
        detour_choice: {
          type: 'choice',
          top: 'detour_1',
          probs: { detour_1: 0.82, detour_2: 0.12, hold_in_place: 0.04, return_to_depot: 0.02 },
          confidence: 0.82,
        },
        detour_stays_safe: {
          type: 'noul',
          p: 0.84,
          confidence: 0.84,
        },
      },
      lowConfidence: [],
      cached: false,
      latencyMs: 135,
      usage: { inputTokens: 860, neurons: 2.97 },
      simTime: 1450,
    },
    'dec-commander-1': {
      id: 'dec-commander-1',
      purpose: 'commander',
      stateHash: 'sha256:commander-mock-1460',
      ladder: ['clef-flash', 'clef'],
      provider: 'clef',
      answers: {
        release: {
          type: 'choice',
          top: 'escalate_human',
          probs: { go: 0.36, hold: 0.38, escalate_human: 0.26 },
          confidence: 0.38,
        },
        needs_human: {
          type: 'noul',
          p: 0.62,
          confidence: 0.62,
        },
      },
      lowConfidence: ['release', 'needs_human'],
      escalatedFrom: ['clef-flash'],
      cached: false,
      latencyMs: 390,
      usage: { inputTokens: 1410, neurons: 30.76 },
      simTime: 1460,
    },
  };
}

function createDemoAgents(): AgentCardState[] {
  return [
    {
      id: 'sentinel',
      name: 'Weather & Hazard Sentinel',
      status: 'acting',
      lastSummary: 'Musi Puranapul danger raised to Level 3 (Severe); closure active.',
      lastDecisionId: 'dec-sentinel-1',
      lastProvider: 'clef-flash',
      lastCached: false,
      lastLatencyMs: 142,
      lastConfidence: 0.86,
      updatedSim: 1440,
    },
    {
      id: 'broker',
      name: 'Supply & Inventory Broker',
      status: 'acting',
      lastSummary: 'Split water order across Bolarum (1,200 L) and Medchal (4,800 L).',
      lastDecisionId: 'dec-broker-1',
      lastProvider: 'clef-flash',
      lastCached: false,
      lastLatencyMs: 128,
      lastConfidence: 0.79,
      updatedSim: 1445,
    },
    {
      id: 'navigator',
      name: 'Safe-Route Navigator',
      status: 'acting',
      lastSummary: 'Rerouted veh-tanker-1 via western bypass avoiding Musi Puranapul.',
      lastDecisionId: 'dec-navigator-1',
      lastProvider: 'clef-flash',
      lastCached: false,
      lastLatencyMs: 135,
      lastConfidence: 0.82,
      updatedSim: 1450,
    },
    {
      id: 'commander',
      name: 'Dispatch Commander',
      status: 'waiting_override',
      lastSummary: 'Begumpet underpass borderline (18.2 mm/h rising); held for human override.',
      lastDecisionId: 'dec-commander-1',
      lastProvider: 'clef',
      lastCached: false,
      lastLatencyMs: 390,
      lastConfidence: 0.62,
      updatedSim: 1460,
    },
  ];
}

function createLiveAgents(): AgentCardState[] {
  return [
    {
      id: 'sentinel',
      name: 'Weather & Hazard Sentinel',
      status: 'idle',
      lastSummary: 'All Hyderabad corridors nominal under live Open-Meteo telemetry.',
      lastProvider: 'clef-flash',
      lastCached: true,
      lastLatencyMs: 4,
      lastConfidence: 0.94,
      updatedSim: 0,
    },
    {
      id: 'broker',
      name: 'Supply & Inventory Broker',
      status: 'idle',
      lastSummary: 'Standing by for relief supply requests.',
      updatedSim: 0,
    },
    {
      id: 'navigator',
      name: 'Safe-Route Navigator',
      status: 'idle',
      lastSummary: 'No active corridor closures detected.',
      updatedSim: 0,
    },
    {
      id: 'commander',
      name: 'Dispatch Commander',
      status: 'idle',
      lastSummary: 'Fleet ready across 5 simulated Hyderabad depots.',
      updatedSim: 0,
    },
  ];
}

export const MOCK_BUDGET_SNAPSHOT: BudgetSnapshot = BudgetSnapshotSchema.parse({
  cfNeuronsUsed: 41.0,
  cfNeuronsCap: 8000,
  cfRemainingPct: 99.49,
  geminiDecisionsUsed: 0,
  geminiDecisionsCap: 10000,
  hydrogenCallsUsed: 2,
  hydrogenCallsCap: 20,
  mapsCallsUsed: 0,
  mapsCallsCap: 40,
  sessionDecisionsUsed: 4,
  sessionDecisionsCap: 400,
  updatedAt: '2026-12-10T07:00:00.000Z',
});

export function createMockSnapshot(mode: AppMode = 'demo'): WorldSnapshot {
  const isDemo = mode === 'demo';
  const snapshot: WorldSnapshot = {
    sessionId: isDemo ? 'sess-demo-cloudburst-1' : 'sess-live-hyd-1',
    mode,
    ...(isDemo ? { scenarioId: 'cloudburst' } : {}),
    seed: 20261210,
    simTimeS: isDemo ? 1460 : 0,
    speed: 1,
    paused: false,
    stormPhase: isDemo ? 'building' : 'calm',
    rainOverrideMmH: null,
    zones: MOCK_ZONES,
    zoneStates: isDemo ? createDemoZoneStates() : createLiveZoneStates(),
    hazards: isDemo
      ? [
          {
            id: 'haz-musi-puranapul',
            zoneId: 'musi-puranapul',
            polygon: approxRing({ lat: 17.369, lng: 78.47 }, 700),
            level: 3,
            activatedSim: 1440,
          },
        ]
      : [],
    depots: [
      {
        id: 'dep-central-bolarum',
        name: 'Central Depot (Bolarum)',
        loc: { lat: 17.47, lng: 78.51 },
        stock: { water_l: 1200, food_kits: 800, med_kits: 350, generators: 4 },
        reserved: isDemo ? { water_l: 1200, food_kits: 200 } : { water_l: 0, food_kits: 0 },
        illustrative: true,
      },
      {
        id: 'dep-north-medchal',
        name: 'North Depot (Medchal)',
        loc: { lat: 17.63, lng: 78.48 },
        stock: { water_l: 25000, food_kits: 1200, med_kits: 400, generators: 6 },
        reserved: isDemo ? { water_l: 4800 } : { water_l: 0 },
        illustrative: true,
      },
      {
        id: 'dep-south-shamshabad',
        name: 'South Depot (Shamshabad)',
        loc: { lat: 17.26, lng: 78.4 },
        stock: { water_l: 18000, food_kits: 900, med_kits: 300, generators: 4 },
        reserved: { water_l: 0 },
        illustrative: true,
      },
    ],
    camps: [
      {
        id: 'camp-mehdipatnam',
        name: 'Mehdipatnam Relief Camp',
        loc: { lat: 17.395, lng: 78.43 },
        population: 1850,
        illustrative: true,
      },
      {
        id: 'camp-malakpet',
        name: 'Malakpet Relief Camp',
        loc: { lat: 17.375, lng: 78.51 },
        population: 1420,
        illustrative: true,
      },
      {
        id: 'camp-kukatpally',
        name: 'Kukatpally Relief Camp',
        loc: { lat: 17.495, lng: 78.4 },
        population: 2100,
        illustrative: true,
      },
    ],
    fleet: [
      {
        id: 'veh-tanker-1',
        type: 'tanker',
        capacity: { water_l: 10000 },
        homeDepotId: 'dep-north-medchal',
        loc: isDemo ? { lat: 17.482, lng: 78.431 } : { lat: 17.63, lng: 78.48 },
        state: isDemo ? 'enroute' : 'idle',
        ...(isDemo ? { routeId: 'route-detour-1' } : {}),
        progressM: isDemo ? 18500 : 0,
        cargo: isDemo ? { water_l: 4800 } : {},
        heading: isDemo ? 196 : 0,
        ...(isDemo ? { orderId: 'ord-mock-1', targetCampId: 'camp-mehdipatnam' } : {}),
        speedKph: 30,
        illustrative: true,
      },
      {
        id: 'veh-truck-1',
        type: 'truck',
        capacity: { food_kits: 400, med_kits: 150 },
        homeDepotId: 'dep-central-bolarum',
        loc: isDemo ? { lat: 17.448, lng: 78.472 } : { lat: 17.47, lng: 78.51 },
        state: isDemo ? 'holding' : 'idle',
        ...(isDemo ? { routeId: 'route-begumpet-hold' } : {}),
        progressM: isDemo ? 4200 : 0,
        cargo: isDemo ? { food_kits: 200 } : {},
        heading: 225,
        ...(isDemo ? { orderId: 'ord-mock-1', targetCampId: 'camp-mehdipatnam' } : {}),
        speedKph: 30,
        illustrative: true,
      },
      {
        id: 'veh-medvan-1',
        type: 'medvan',
        capacity: { med_kits: 300 },
        homeDepotId: 'dep-central-bolarum',
        loc: { lat: 17.47, lng: 78.51 },
        state: 'idle',
        progressM: 0,
        cargo: {},
        speedKph: 35,
        illustrative: true,
      },
      {
        id: 'veh-gen-1',
        type: 'generator',
        capacity: { generators: 4 },
        homeDepotId: 'dep-south-shamshabad',
        loc: { lat: 17.26, lng: 78.4 },
        state: 'idle',
        progressM: 0,
        cargo: {},
        speedKph: 28,
        illustrative: true,
      },
    ],
    routes: isDemo
      ? [
          {
            id: 'route-detour-1',
            vehicleId: 'veh-tanker-1',
            fromId: 'dep-north-medchal',
            toId: 'camp-mehdipatnam',
            polyline: 'ojrjB_c_~Mne`@~uJfuKo}@',
            distanceM: 29400,
            durationS: 3528,
            variant: 'detour',
            source: 'baked',
            hazardsHit: [],
            reason: 'Western Outer Ring bypass clears Musi Puranapul Level 3 closure.',
          },
          {
            id: 'route-begumpet-hold',
            vehicleId: 'veh-truck-1',
            fromId: 'dep-central-bolarum',
            toId: 'camp-mehdipatnam',
            polyline: 'obsiBo~d~MvyE~rN~xF?',
            distanceM: 14100,
            durationS: 1692,
            variant: 'baseline',
            source: 'baked',
            hazardsHit: ['begumpet-underpass'],
            reason: 'Holding outside Begumpet underpass pending human override approval.',
          },
        ]
      : [],
    requests: isDemo
      ? [
          {
            id: 'req-mock-1',
            campId: 'camp-mehdipatnam',
            items: { water_l: 6000, food_kits: 200 },
            priority: 'high',
            note: 'Lowland ward shelter running low on drinking water.',
            createdSim: 720,
            status: 'dispatched',
          },
        ]
      : [],
    orders: isDemo
      ? [
          {
            id: 'ord-mock-1',
            requestId: 'req-mock-1',
            campId: 'camp-mehdipatnam',
            lines: [
              { depotId: 'dep-central-bolarum', item: 'water_l', qty: 1200 },
              { depotId: 'dep-central-bolarum', item: 'food_kits', qty: 200 },
              { depotId: 'dep-north-medchal', item: 'water_l', qty: 4800 },
            ],
            shortfall: {},
            rationale:
              'Central depot water stock limited to 1,200 L; split remaining 4,800 L from North Medchal depot.',
            decisionId: 'dec-broker-1',
            planId: 'plan_b',
            etaMin: 58,
            fillPct: 100,
            status: 'dispatched',
          },
        ]
      : [],
    overrides: isDemo
      ? [
          {
            id: 'ovr-begumpet-1',
            decisionId: 'dec-commander-1',
            questionId: 'needs_human',
            agent: 'commander',
            summary: 'Confirm dispatch across Begumpet underpass (18.2 mm/h rising)',
            context:
              'Begumpet underpass rainfall is 18.2 mm/h rising; Clef confidence 0.62 (< 0.70 threshold). Safe default holds veh-truck-1.',
            options: ['approve_go', 'hold', 'reject_reroute'],
            probs: { approve_go: 0.36, hold: 0.38, reject_reroute: 0.26 },
            safeDefault: 'hold',
            status: 'pending',
            createdSim: 1460,
          },
        ]
      : [],
    decisions: isDemo ? createDemoDecisions() : {},
    weatherCells: [
      {
        id: 'cell-north',
        name: 'North (Alwal/Medchal)',
        loc: { lat: 17.48, lng: 78.46 },
        illustrative: true,
      },
      {
        id: 'cell-centre',
        name: 'Centre (Musi/Abids)',
        loc: { lat: 17.385, lng: 78.4867 },
        illustrative: true,
      },
      {
        id: 'cell-west',
        name: 'West (Gachibowli)',
        loc: { lat: 17.42, lng: 78.35 },
        illustrative: true,
      },
      { id: 'cell-east', name: 'East (Uppal)', loc: { lat: 17.4, lng: 78.56 }, illustrative: true },
    ],
    weatherObs: {
      'cell-north': {
        cellId: 'cell-north',
        rainMmH: isDemo ? 18.2 : 0.0,
        rainNext3hMm: isDemo ? 44.5 : 0.4,
        rain24hMm: isDemo ? 72.0 : 1.8,
        windKph: isDemo ? 26.0 : 9.8,
        windGustsKph: isDemo ? 41.0 : 15.0,
        rainTrend: isDemo ? 'rising' : 'steady',
        observedAt: '2026-12-10T07:00:00.000Z',
        hourlyForecast: [
          {
            time: '2026-12-10T07:00:00Z',
            rainMmH: isDemo ? 18.2 : 0.0,
            precipProb: isDemo ? 90 : 10,
            windKph: 24,
          },
          {
            time: '2026-12-10T08:00:00Z',
            rainMmH: isDemo ? 32.0 : 0.2,
            precipProb: isDemo ? 95 : 15,
            windKph: 29,
          },
        ],
        stale: false,
      },
      'cell-centre': {
        cellId: 'cell-centre',
        rainMmH: isDemo ? 38.4 : 0.4,
        rainNext3hMm: isDemo ? 86.2 : 1.2,
        rain24hMm: isDemo ? 124.5 : 3.5,
        windKph: isDemo ? 34.0 : 11.2,
        rainTrend: isDemo ? 'rising' : 'steady',
        observedAt: '2026-12-10T07:00:00.000Z',
        stale: false,
      },
      'cell-west': {
        cellId: 'cell-west',
        rainMmH: isDemo ? 24.1 : 0.2,
        rainNext3hMm: isDemo ? 52.0 : 0.8,
        rain24hMm: isDemo ? 81.0 : 2.1,
        windKph: isDemo ? 28.0 : 10.5,
        rainTrend: isDemo ? 'rising' : 'steady',
        observedAt: '2026-12-10T07:00:00.000Z',
        stale: false,
      },
      'cell-east': {
        cellId: 'cell-east',
        rainMmH: isDemo ? 16.0 : 0.1,
        rainNext3hMm: isDemo ? 39.0 : 0.5,
        rain24hMm: isDemo ? 64.0 : 1.9,
        windKph: isDemo ? 23.0 : 9.6,
        rainTrend: isDemo ? 'rising' : 'steady',
        observedAt: '2026-12-10T07:00:00.000Z',
        stale: false,
      },
    },
    riverObs: {
      stationId: 'musi-hyd-glofas',
      loc: { lat: 17.37, lng: 78.48 },
      dischargeM3s: isDemo ? 216.0 : 49.5,
      baselineMedianM3s: 45.0,
      dischargeRatio: isDemo ? 4.8 : 1.1,
      dailySeries: [
        { date: '2026-12-09', dischargeM3s: isDemo ? 140.0 : 46.2 },
        { date: '2026-12-10', dischargeM3s: isDemo ? 216.0 : 49.5 },
      ],
      observedAt: '2026-12-10T07:00:00.000Z',
      stale: false,
    },
    agents: isDemo ? createDemoAgents() : createLiveAgents(),
    brief: isDemo
      ? {
          headline: 'Musi Corridor Severe Flood Watch — 1 Split Order Enroute, 1 Override Pending',
          bullets: [
            'Musi Puranapul closed at Danger Level 3 (38.4 mm/h rain, 4.8x river ratio).',
            'Central Bolarum depot depleted water; 6,000 L request split with North Medchal.',
            'Tanker veh-tanker-1 safely rerouted around Musi via western bypass.',
          ],
          risks: [
            'Begumpet underpass rainfall (18.2 mm/h rising) presents borderline flash-ponding risk.',
          ],
          nextActions: [
            'Resolve human override for veh-truck-1 at Begumpet underpass.',
            'Monitor rain intensity ramp toward projected t+30m peak.',
          ],
          generatedSim: 1460,
          source: 'gemini-4-hydrogen',
        }
      : null,
    kpis: isDemo
      ? {
          requestsTotal: 1,
          ordersDelivered: 0,
          reroutesCount: 1,
          overridesTriggered: 1,
          overridesResolved: 0,
          hazardExposureSeconds: 0,
          splitOrdersCount: 1,
        }
      : {
          requestsTotal: 0,
          ordersDelivered: 0,
          reroutesCount: 0,
          overridesTriggered: 0,
          overridesResolved: 0,
          hazardExposureSeconds: 0,
          splitOrdersCount: 0,
        },
  };

  return WorldSnapshotSchema.parse(snapshot);
}

const mockAgentEvents: AgentEvent[] = [
  {
    id: 'ev-1',
    seq: 1,
    simTime: 1440,
    agent: 'sentinel',
    type: 'weather.updated',
    summary: 'Centre cell rain reached 38.4 mm/h (rising); Musi discharge ratio 4.8x.',
    payload: { cellId: 'cell-centre', rainMmH: 38.4, dischargeRatio: 4.8 },
    decisionId: 'dec-sentinel-1',
  },
  {
    id: 'ev-2',
    seq: 2,
    simTime: 1440,
    agent: 'sentinel',
    type: 'hazard.activated',
    summary: 'Activated Level 3 hazard on Musi Puranapul Causeway.',
    parentId: 'ev-1',
    payload: { zoneId: 'musi-puranapul', level: 3 },
    decisionId: 'dec-sentinel-1',
  },
  {
    id: 'ev-3',
    seq: 3,
    simTime: 1441,
    agent: 'sentinel',
    type: 'agent.handoff',
    summary: 'Sentinel handed off Musi Puranapul closure alert to Navigator.',
    parentId: 'ev-2',
    payload: {
      from: 'sentinel',
      to: 'navigator',
      reason: 'Musi Puranapul Level 3 closure active',
      entityId: 'haz-musi-puranapul',
    },
  },
  {
    id: 'ev-4',
    seq: 4,
    simTime: 1442,
    agent: 'human',
    type: 'order.requested',
    summary: 'Relief request req-mock-1 submitted for Mehdipatnam Relief Camp.',
    payload: {
      requestId: 'req-mock-1',
      campId: 'camp-mehdipatnam',
      items: { water_l: 6000, food_kits: 200 },
      priority: 'high',
    },
  },
  {
    id: 'ev-5',
    seq: 5,
    simTime: 1445,
    agent: 'broker',
    type: 'order.planned',
    summary: 'Planned split PO ord-mock-1 across Bolarum and Medchal depots.',
    parentId: 'ev-4',
    payload: { orderId: 'ord-mock-1', planId: 'plan_b', split: true },
    decisionId: 'dec-broker-1',
  },
  {
    id: 'ev-6',
    seq: 6,
    simTime: 1448,
    agent: 'navigator',
    type: 'route.blocked',
    summary: 'Baseline corridor blocked by Musi Puranapul Level 3 hazard.',
    parentId: 'ev-3',
    payload: { vehicleId: 'veh-tanker-1', zoneId: 'musi-puranapul' },
  },
  {
    id: 'ev-7',
    seq: 7,
    simTime: 1450,
    agent: 'navigator',
    type: 'route.replanned',
    summary: 'Rerouted veh-tanker-1 onto detour route-detour-1 (0 hazards hit).',
    parentId: 'ev-6',
    payload: { vehicleId: 'veh-tanker-1', routeId: 'route-detour-1', variant: 'detour' },
    decisionId: 'dec-navigator-1',
  },
  {
    id: 'ev-8',
    seq: 8,
    simTime: 1452,
    agent: 'broker',
    type: 'agent.handoff',
    summary: 'Broker handed off split order ord-mock-1 to Commander for release.',
    parentId: 'ev-5',
    payload: {
      from: 'broker',
      to: 'commander',
      reason: 'Split PO ready for dispatch evaluation',
      entityId: 'ord-mock-1',
    },
  },
  {
    id: 'ev-9',
    seq: 9,
    simTime: 1460,
    agent: 'commander',
    type: 'override.requested',
    summary:
      'Escalated Begumpet underpass crossing (confidence 0.62 < 0.70); safe default HOLD applied.',
    parentId: 'ev-8',
    payload: {
      overrideId: 'ovr-begumpet-1',
      vehicleId: 'veh-truck-1',
      safeDefault: 'hold',
    },
    decisionId: 'dec-commander-1',
  },
  {
    id: 'ev-10',
    seq: 10,
    simTime: 1460,
    agent: 'commander',
    type: 'brief.generated',
    summary: 'Generated situation brief via Gemini 4 Hydrogen.',
    payload: { source: 'gemini-4-hydrogen' },
  },
];

const RAW_MOCK_SSE_EVENTS: SseEvent[] = [
  {
    event: 'snapshot',
    id: '0',
    data: createMockSnapshot('demo'),
  },
  ...mockAgentEvents.map((ev): SseEvent => ({
    event: 'agent_event',
    id: String(ev.seq),
    data: ev,
  })),
  {
    event: 'tick',
    id: '11',
    data: {
      seq: 11,
      simTime: 1465,
      paused: false,
      speed: 1,
      stormPhase: 'building',
      vehicles: [
        {
          id: 'veh-tanker-1',
          lat: 17.475,
          lng: 78.428,
          heading: 196,
          state: 'enroute',
          progressM: 18542,
          routeId: 'route-detour-1',
        },
        {
          id: 'veh-truck-1',
          lat: 17.448,
          lng: 78.472,
          heading: 225,
          state: 'holding',
          progressM: 4200,
          routeId: 'route-begumpet-hold',
        },
      ],
      zones: [
        {
          id: 'musi-puranapul',
          danger: 3,
          closure: true,
          rainMmH: 38.4,
          dischargeRatio: 4.8,
          source: 'clef-flash',
        },
        {
          id: 'begumpet-underpass',
          danger: 2,
          closure: true,
          rainMmH: 18.2,
          source: 'clef',
        },
      ],
    },
  },
  {
    event: 'budget',
    id: '12',
    data: MOCK_BUDGET_SNAPSHOT,
  },
];

export const MOCK_SSE_EVENTS: readonly SseEvent[] = RAW_MOCK_SSE_EVENTS.map((ev) =>
  SseEventSchema.parse(ev),
);

export function formatSseFrame(ev: SseEvent): string {
  const lines: string[] = [];
  if (ev.id !== undefined) {
    lines.push(`id: ${ev.id}`);
  }
  lines.push(`event: ${ev.event}`);
  lines.push(`data: ${JSON.stringify(ev.data)}`);
  return `${lines.join('\n')}\n\n`;
}

export function createMockSseStreamText(): string {
  return MOCK_SSE_EVENTS.map((ev) => formatSseFrame(ev)).join('');
}
