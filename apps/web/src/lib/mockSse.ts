import type {
  AgentEvent,
  AppMode,
  BudgetSnapshot,
  DecisionRecord,
  LatLng,
  SseTickPayload,
  WorldSnapshot,
  Zone,
} from '../types/contracts.js';

function circlePolygon(center: LatLng, radiusM: number, points = 16): LatLng[] {
  const latDegPerM = 1 / 111_320;
  const lngDegPerM = 1 / (111_320 * Math.cos((center.lat * Math.PI) / 180));
  const poly: LatLng[] = [];
  for (let i = 0; i < points; i += 1) {
    const angle = (2 * Math.PI * i) / points;
    poly.push({
      lat: center.lat + Math.sin(angle) * radiusM * latDegPerM,
      lng: center.lng + Math.cos(angle) * radiusM * lngDegPerM,
    });
  }
  return poly;
}

const RAW_ZONES: Array<{
  id: string;
  name: string;
  kind: Zone['kind'];
  lat: number;
  lng: number;
  radiusM: number;
  cellId: string;
  vulnerability: 0 | 1;
}> = [
  {
    id: 'musi-attapur',
    name: 'Musi Attapur',
    kind: 'river',
    lat: 17.3675,
    lng: 78.4255,
    radiusM: 600,
    cellId: 'centre',
    vulnerability: 1,
  },
  {
    id: 'musi-puranapul',
    name: 'Musi Puranapul',
    kind: 'river',
    lat: 17.369,
    lng: 78.47,
    radiusM: 500,
    cellId: 'centre',
    vulnerability: 1,
  },
  {
    id: 'musi-chaderghat',
    name: 'Musi Chaderghat',
    kind: 'river',
    lat: 17.3805,
    lng: 78.4985,
    radiusM: 600,
    cellId: 'centre',
    vulnerability: 1,
  },
  {
    id: 'musi-amberpet',
    name: 'Musi Amberpet',
    kind: 'river',
    lat: 17.3925,
    lng: 78.526,
    radiusM: 600,
    cellId: 'east',
    vulnerability: 1,
  },
  {
    id: 'hussainsagar-tankbund',
    name: 'Hussainsagar Tank Bund',
    kind: 'lake',
    lat: 17.413,
    lng: 78.4735,
    radiusM: 700,
    cellId: 'centre',
    vulnerability: 0,
  },
  {
    id: 'kukatpally-nala',
    name: 'Kukatpally Nala',
    kind: 'nala',
    lat: 17.488,
    lng: 78.415,
    radiusM: 600,
    cellId: 'north',
    vulnerability: 1,
  },
  {
    id: 'mehdipatnam-underpass',
    name: 'Mehdipatnam Underpass',
    kind: 'underpass',
    lat: 17.393,
    lng: 78.44,
    radiusM: 400,
    cellId: 'west',
    vulnerability: 1,
  },
  {
    id: 'begumpet-underpass',
    name: 'Begumpet Underpass',
    kind: 'underpass',
    lat: 17.441,
    lng: 78.464,
    radiusM: 400,
    cellId: 'north',
    vulnerability: 1,
  },
  {
    id: 'saroornagar-lake',
    name: 'Saroornagar Lake',
    kind: 'lake',
    lat: 17.3515,
    lng: 78.532,
    radiusM: 700,
    cellId: 'east',
    vulnerability: 0,
  },
  {
    id: 'lbnagar-lowlying',
    name: 'LB Nagar Low-Lying',
    kind: 'lowlying',
    lat: 17.349,
    lng: 78.552,
    radiusM: 600,
    cellId: 'east',
    vulnerability: 1,
  },
  {
    id: 'uppal-nala',
    name: 'Uppal Nala',
    kind: 'nala',
    lat: 17.405,
    lng: 78.558,
    radiusM: 500,
    cellId: 'east',
    vulnerability: 1,
  },
  {
    id: 'gachibowli-lowlying',
    name: 'Gachibowli Low-Lying',
    kind: 'lowlying',
    lat: 17.435,
    lng: 78.35,
    radiusM: 500,
    cellId: 'west',
    vulnerability: 0,
  },
];

export function createMockSnapshot(mode: AppMode, scenarioId = 'cloudburst'): WorldSnapshot {
  const zones: Zone[] = RAW_ZONES.map((z) => {
    const center = { lat: z.lat, lng: z.lng };
    return {
      id: z.id,
      name: z.name,
      kind: z.kind,
      center,
      radiusM: z.radiusM,
      polygon: circlePolygon(center, z.radiusM),
      cellId: z.cellId,
      vulnerability: z.vulnerability,
      illustrative: true,
    };
  });

  const isDemo = mode === 'demo';
  const zoneStates: WorldSnapshot['zoneStates'] = {};
  for (const z of zones) {
    const isPuranapul = isDemo && z.id === 'musi-puranapul';
    const isBegumpet = isDemo && z.id === 'begumpet-underpass';
    zoneStates[z.id] = {
      zoneId: z.id,
      rainMmH: isPuranapul ? 38 : isBegumpet ? 18 : isDemo ? 12 : 2.1,
      rain3hMm: isPuranapul ? 88 : isDemo ? 34 : 5.4,
      rain24hMm: isPuranapul ? 124 : isDemo ? 48 : 11.2,
      windKph: isDemo ? 34 : 14,
      dischargeRatio: z.kind === 'river' ? (isPuranapul ? 6.4 : 2.2) : 1.1,
      danger: isPuranapul ? 3 : isBegumpet ? 2 : 0,
      dangerProbs: isPuranapul ? [0.02, 0.06, 0.19, 0.56, 0.17] : [0.78, 0.15, 0.05, 0.02, 0.0],
      closure: isPuranapul,
      source: isPuranapul ? 'clef' : 'clef-flash',
      updatedSim: isDemo ? 1440 : 0,
    };
  }

  const decSentinel: DecisionRecord = {
    id: 'dec-sentinel-mock-1',
    purpose: 'sentinel',
    provider: 'clef',
    stateHash: 'a91f4c02e8',
    answers: {
      'musi-puranapul__danger': {
        type: 'score',
        level: 2.8,
        probs: [0.02, 0.06, 0.19, 0.56, 0.17],
        confidence: 0.73,
      },
      'musi-puranapul__closure': { type: 'noul', p: 0.84, confidence: 0.84 },
      storm_phase: {
        type: 'choice',
        top: 'building',
        probs: { calm: 0.04, building: 0.76, peak: 0.16, receding: 0.04 },
        confidence: 0.76,
      },
    },
    lowConfidence: [],
    escalatedFrom: ['clef-flash'],
    cached: false,
    latencyMs: 312,
    usage: { inputTokens: 1420, neurons: 31 },
    simTime: 1440,
  };

  const decOverride: DecisionRecord = {
    id: 'dec-commander-mock-2',
    purpose: 'commander',
    provider: 'clef',
    stateHash: '7b3d110f9c',
    answers: {
      needs_human: { type: 'noul', p: 0.54, confidence: 0.54 },
      release: {
        type: 'choice',
        top: 'hold',
        probs: { go: 0.34, hold: 0.48, escalate_human: 0.18 },
        confidence: 0.48,
      },
    },
    lowConfidence: ['needs_human', 'release'],
    escalatedFrom: ['clef-flash'],
    cached: false,
    latencyMs: 410,
    usage: { inputTokens: 1180, neurons: 26 },
    simTime: 1480,
  };

  return {
    sessionId: `mock-${mode}-session`,
    mode,
    scenarioId,
    simTime: isDemo ? 1480 : 0,
    running: isDemo,
    speed: 1,
    zones,
    zoneStates,
    hazards: isDemo
      ? [
          {
            id: 'haz-puranapul',
            zoneId: 'musi-puranapul',
            polygon: circlePolygon({ lat: 17.369, lng: 78.47 }, 700),
            level: 3,
            activatedSim: 1440,
          },
        ]
      : [],
    depots: [
      {
        id: 'dep-north-medchal',
        name: 'North Depot (Medchal)',
        loc: { lat: 17.63, lng: 78.48 },
        stock: { water_l: 25000, food_kits: 900, med_kits: 400, generators: 6 },
        illustrative: true,
      },
      {
        id: 'dep-west-patancheru',
        name: 'West Depot (Patancheru)',
        loc: { lat: 17.53, lng: 78.265 },
        stock: { water_l: 20000, food_kits: 750, med_kits: 350, generators: 5 },
        illustrative: true,
      },
      {
        id: 'dep-south-shamshabad',
        name: 'South Depot (Shamshabad)',
        loc: { lat: 17.26, lng: 78.4 },
        stock: { water_l: 18000, food_kits: 800, med_kits: 300, generators: 4 },
        illustrative: true,
      },
      {
        id: 'dep-east-ghatkesar',
        name: 'East Depot (Ghatkesar)',
        loc: { lat: 17.44, lng: 78.68 },
        stock: { water_l: 22000, food_kits: 650, med_kits: 300, generators: 4 },
        illustrative: true,
      },
      {
        id: 'dep-central-bolarum',
        name: 'Central Depot (Bolarum)',
        loc: { lat: 17.47, lng: 78.51 },
        stock: { water_l: 1500, food_kits: 500, med_kits: 280, generators: 3 },
        illustrative: true,
      },
    ],
    camps: [
      {
        id: 'camp-lbnagar',
        name: 'LB Nagar Relief Camp',
        loc: { lat: 17.338, lng: 78.56 },
        illustrative: true,
      },
      {
        id: 'camp-mehdipatnam',
        name: 'Mehdipatnam Camp',
        loc: { lat: 17.395, lng: 78.43 },
        illustrative: true,
      },
      {
        id: 'camp-kukatpally',
        name: 'Kukatpally Camp',
        loc: { lat: 17.495, lng: 78.4 },
        illustrative: true,
      },
      { id: 'camp-uppal', name: 'Uppal Camp', loc: { lat: 17.4, lng: 78.565 }, illustrative: true },
      {
        id: 'camp-malakpet',
        name: 'Malakpet Camp',
        loc: { lat: 17.375, lng: 78.51 },
        illustrative: true,
      },
      {
        id: 'camp-gachibowli',
        name: 'Gachibowli Camp',
        loc: { lat: 17.442, lng: 78.36 },
        illustrative: true,
      },
    ],
    requests: isDemo
      ? [
          {
            id: 'req-1',
            campId: 'camp-malakpet',
            items: { water_l: 6000, food_kits: 200 },
            priority: 'high',
            note: 'Musi corridor residents sheltered at Malakpet school',
            createdSim: 120,
            status: 'dispatched',
          },
        ]
      : [],
    orders: isDemo
      ? [
          {
            id: 'po-1',
            requestId: 'req-1',
            lines: [
              { depotId: 'dep-central-bolarum', item: 'water_l', qty: 1500 },
              { depotId: 'dep-east-ghatkesar', item: 'water_l', qty: 4500 },
              { depotId: 'dep-central-bolarum', item: 'food_kits', qty: 200 },
            ],
            shortfall: {},
            rationale: 'Central depot water low; split fulfillment with East Ghatkesar.',
            decisionId: 'dec-sentinel-mock-1',
          },
        ]
      : [],
    vehicles: [
      {
        id: 'veh-tanker-1',
        type: 'tanker',
        capacity: { water_l: 10000 },
        homeDepotId: 'dep-central-bolarum',
        loc: { lat: 17.432, lng: 78.505 },
        heading: 175,
        state: isDemo ? 'enroute' : 'idle',
        routeId: isDemo ? 'rt-1' : undefined,
        progressM: isDemo ? 3200 : 0,
        cargo: isDemo ? { water_l: 1500 } : {},
        illustrative: true,
      },
      {
        id: 'veh-tanker-2',
        type: 'tanker',
        capacity: { water_l: 10000 },
        homeDepotId: 'dep-east-ghatkesar',
        loc: { lat: 17.415, lng: 78.605 },
        heading: 230,
        state: isDemo ? 'holding' : 'idle',
        routeId: isDemo ? 'rt-2' : undefined,
        progressM: isDemo ? 4100 : 0,
        cargo: isDemo ? { water_l: 4500 } : {},
        illustrative: true,
      },
      {
        id: 'veh-truck-1',
        type: 'truck',
        capacity: { food_kits: 400, med_kits: 150 },
        homeDepotId: 'dep-north-medchal',
        loc: { lat: 17.63, lng: 78.48 },
        state: 'idle',
        progressM: 0,
        cargo: {},
        illustrative: true,
      },
      {
        id: 'veh-truck-2',
        type: 'truck',
        capacity: { food_kits: 400, med_kits: 150 },
        homeDepotId: 'dep-west-patancheru',
        loc: { lat: 17.53, lng: 78.265 },
        state: 'idle',
        progressM: 0,
        cargo: {},
        illustrative: true,
      },
      {
        id: 'veh-medvan-1',
        type: 'medvan',
        capacity: { med_kits: 300 },
        homeDepotId: 'dep-south-shamshabad',
        loc: { lat: 17.26, lng: 78.4 },
        state: 'idle',
        progressM: 0,
        cargo: {},
        illustrative: true,
      },
      {
        id: 'veh-gen-1',
        type: 'generator',
        capacity: { generators: 4 },
        homeDepotId: 'dep-central-bolarum',
        loc: { lat: 17.47, lng: 78.51 },
        state: 'idle',
        progressM: 0,
        cargo: {},
        illustrative: true,
      },
    ],
    routes: isDemo
      ? [
          {
            id: 'rt-1',
            vehicleId: 'veh-tanker-1',
            fromId: 'dep-central-bolarum',
            toId: 'camp-malakpet',
            polyline: [
              { lat: 17.47, lng: 78.51 },
              { lat: 17.432, lng: 78.505 },
              { lat: 17.398, lng: 78.532 },
              { lat: 17.375, lng: 78.51 },
            ],
            distanceM: 12400,
            durationS: 1480,
            variant: 'detour',
            source: 'baked',
            hazardsHit: [],
            reason: 'Bypassing Musi Puranapul flood zone (+4 min)',
          },
          {
            id: 'rt-2',
            vehicleId: 'veh-tanker-2',
            fromId: 'dep-east-ghatkesar',
            toId: 'camp-mehdipatnam',
            polyline: [
              { lat: 17.44, lng: 78.68 },
              { lat: 17.415, lng: 78.605 },
              { lat: 17.441, lng: 78.464 },
              { lat: 17.395, lng: 78.43 },
            ],
            distanceM: 28100,
            durationS: 3200,
            variant: 'baseline',
            source: 'baked',
            hazardsHit: ['begumpet-underpass'],
            reason: 'Held pending Begumpet Underpass human override',
          },
        ]
      : [],
    overrides: isDemo
      ? [
          {
            id: 'ovr-begumpet-1',
            decisionId: 'dec-commander-mock-2',
            questionId: 'release',
            context:
              'Begumpet Underpass at 18 mm/h rising rain (confidence 0.48 < 0.70). Safe default HOLD applied for veh-tanker-2.',
            options: ['go', 'hold', 'escalate_human'],
            probs: { go: 0.34, hold: 0.48, escalate_human: 0.18 },
            safeDefault: 'hold',
            status: 'pending',
            createdSim: 1480,
          },
        ]
      : [],
    decisions: {
      [decSentinel.id]: decSentinel,
      [decOverride.id]: decOverride,
    },
    brief: isDemo
      ? {
          headline:
            'Cloudburst building over Musi corridor; 1 convoy rerouted, 1 held for human review.',
          bullets: [
            'Musi Puranapul closed at Danger Level 3 (Clef confidence 0.84).',
            'Central Depot water depleted; split PO issued with East Ghatkesar.',
            'veh-tanker-1 rerouted around Musi corridor with 0 hazard exposure.',
          ],
          risks: ['Begumpet Underpass borderline at 18 mm/h — awaiting Commander override.'],
          nextActions: ['Review pending Begumpet Underpass override in Queue.'],
          generatedAtSim: 1480,
          source: 'template',
        }
      : {
          headline: 'Live Hyderabad monitoring active — standby for relief requests.',
          bullets: ['Real-time Open-Meteo weather & GloFAS river discharge connected.'],
          risks: [],
          nextActions: ['Create a relief request or run a Readiness Drill to test dispatch.'],
          generatedAtSim: 0,
          source: 'template',
        },
    weatherCells: [
      {
        cellId: 'north',
        name: 'North (Begumpet/Kukatpally)',
        loc: { lat: 17.48, lng: 78.46 },
        rainMmH: isDemo ? 18 : 1.4,
        windKph: 26,
        hourlyRainMm: isDemo
          ? [2, 6, 12, 18, 28, 42, 30, 16, 8, 4, 2, 1]
          : [1.4, 1.2, 0.8, 0.4, 0.0, 0.2, 0.5, 1.0, 1.8, 2.2, 1.1, 0.6],
        stale: false,
      },
      {
        cellId: 'centre',
        name: 'Centre (Musi Corridor)',
        loc: { lat: 17.385, lng: 78.4867 },
        rainMmH: isDemo ? 38 : 2.1,
        windKph: 34,
        hourlyRainMm: isDemo
          ? [4, 10, 24, 38, 62, 54, 32, 18, 10, 5, 2, 1]
          : [2.1, 1.8, 1.5, 1.0, 0.6, 0.4, 0.8, 1.4, 2.0, 1.6, 1.0, 0.5],
        stale: false,
      },
      {
        cellId: 'west',
        name: 'West (Gachibowli)',
        loc: { lat: 17.42, lng: 78.35 },
        rainMmH: isDemo ? 14 : 0.8,
        windKph: 22,
        stale: false,
      },
      {
        cellId: 'east',
        name: 'East (Uppal/LB Nagar)',
        loc: { lat: 17.4, lng: 78.56 },
        rainMmH: isDemo ? 21 : 1.1,
        windKph: 24,
        stale: false,
      },
    ],
    riverObs: {
      stationId: 'musi-glofas-1',
      dischargeRatio: isDemo ? 6.4 : 1.25,
      dailyRatios: isDemo
        ? [1.2, 1.8, 3.1, 6.4, 7.8, 5.2, 3.0]
        : [1.1, 1.2, 1.25, 1.3, 1.2, 1.15, 1.1],
      stale: false,
    },
    budget: {
      cfNeuronsUsed: 57,
      cfNeuronsCap: 8000,
      geminiDecisionsUsed: 0,
      geminiDecisionsCap: 1000,
      hydrogenCallsUsed: 1,
      hydrogenCallsCap: 20,
      mapsCallsUsed: 0,
      mapsCallsCap: 40,
      sessionCallsUsed: 4,
      sessionCallsCap: 400,
    },
  };
}

export function createMockEvents(mode: AppMode): AgentEvent[] {
  if (mode === 'live') {
    return [
      {
        id: 'evt-live-1',
        seq: 1,
        simTime: 0,
        agent: 'sentinel',
        type: 'weather.updated',
        summary: 'Open-Meteo Hyderabad weather & GloFAS river ratio synced (standby).',
        payload: { mode: 'live' },
      },
    ];
  }
  return [
    {
      id: 'evt-1',
      seq: 1,
      simTime: 120,
      agent: 'broker',
      type: 'order.planned',
      summary: 'Split PO-1 for Malakpet Camp (1,500 L Central + 4,500 L East Ghatkesar).',
      payload: { requestId: 'req-1' },
      decisionId: 'dec-sentinel-mock-1',
    },
    {
      id: 'evt-2',
      seq: 2,
      simTime: 1440,
      agent: 'sentinel',
      type: 'hazard.activated',
      summary: 'Musi Puranapul closed (Danger Level 3, Clef p=0.84).',
      payload: { zoneId: 'musi-puranapul', level: 3 },
      decisionId: 'dec-sentinel-mock-1',
    },
    {
      id: 'evt-3',
      seq: 3,
      simTime: 1445,
      agent: 'sentinel',
      type: 'agent.handoff',
      summary: 'Sentinel → Navigator: Musi Puranapul hazard active; verify active routes.',
      payload: { from: 'sentinel', to: 'navigator', reason: 'hazard.activated' },
    },
    {
      id: 'evt-4',
      seq: 4,
      simTime: 1450,
      agent: 'navigator',
      type: 'route.replanned',
      summary: 'veh-tanker-1 rerouted via detour (+4 min, 0 hazard exposure).',
      payload: { vehicleId: 'veh-tanker-1', routeId: 'rt-1' },
    },
    {
      id: 'evt-5',
      seq: 5,
      simTime: 1480,
      agent: 'commander',
      type: 'override.requested',
      summary: 'Begumpet Underpass confidence 0.48 < 0.70 — HOLD applied, awaiting Commander.',
      payload: { overrideId: 'ovr-begumpet-1' },
      decisionId: 'dec-commander-mock-2',
    },
  ];
}

export function createMockTick(snapshot: WorldSnapshot, step: number): SseTickPayload {
  const delta = 0.00035 * step;
  return {
    seq: 10 + step,
    simTime: snapshot.simTime + step * 5,
    running: snapshot.running,
    speed: snapshot.speed,
    vehicles: snapshot.vehicles.map((v) =>
      v.state === 'enroute'
        ? {
            id: v.id,
            lat: v.loc.lat - delta,
            lng: v.loc.lng + delta * 0.4,
            heading: v.heading ?? 170,
            state: v.state,
            progressM: v.progressM + step * 40,
            ...(v.routeId ? { routeId: v.routeId } : {}),
          }
        : {
            id: v.id,
            lat: v.loc.lat,
            lng: v.loc.lng,
            ...(v.heading !== undefined ? { heading: v.heading } : {}),
            state: v.state,
            progressM: v.progressM,
            ...(v.routeId ? { routeId: v.routeId } : {}),
          },
    ),
    zones: snapshot.zones.map((z) => {
      const zs = snapshot.zoneStates[z.id];
      return {
        id: z.id,
        danger: zs?.danger ?? 0,
        closure: zs?.closure ?? false,
        ...(zs?.rainMmH !== undefined ? { rainMmH: zs.rainMmH } : {}),
      };
    }),
  };
}

export function createMockBudget(snapshot: WorldSnapshot): BudgetSnapshot {
  return snapshot.budget;
}
