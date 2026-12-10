import { describe, expect, it } from 'vitest';
import {
  type AgentEvent,
  AgentEventSchema,
  AgentEventTypeSchema,
  type AgentId,
  AgentIdSchema,
  AgentRoleIdSchema,
  AgentStatusSchema,
  type Answer,
  AnswerSchema,
  type ApiErrorEnvelope,
  ApiErrorEnvelopeSchema,
  AppConfigResponseSchema,
  BoundingBoxSchema,
  type BudgetSnapshot,
  BudgetSnapshotSchema,
  CampSchema,
  type Command,
  CommandSchema,
  CreateSessionRequestSchema,
  CreateSessionResponseSchema,
  DEMO_ONLY_COMMAND_TYPES,
  DangerLevelSchema,
  type DecisionRecord,
  DecisionRecordSchema,
  type DecisionRequest,
  DecisionRequestPayloadSchema,
  type DecisionResult,
  DecisionResultSchema,
  DepotSchema,
  EncodedPolylineSchema,
  ErrorCodeSchema,
  FieldReportRequestSchema,
  HandoffPayloadSchema,
  HazardSchema,
  KpiMetricsSchema,
  LatLngSchema,
  type OverrideItem,
  OverrideItemSchema,
  PolygonSchema,
  PolylinePointsSchema,
  PurchaseOrderSchema,
  type QuestionSpec,
  QuestionSpecSchema,
  ReliefRequestSchema,
  RiverObsSchema,
  RoutePlanSchema,
  ScenarioMetaSchema,
  SituationBriefSchema,
  type SseEvent,
  SseEventSchema,
  SupplyItemSchema,
  SupplyItemsSchema,
  SupplyStockSchema,
  VehicleSchema,
  WeatherCellObsSchema,
  WeatherCellSchema,
  type WorldSnapshot,
  WorldSnapshotSchema,
  ZoneSchema,
  ZoneStateSchema,
  createMockSnapshot,
  isDemoOnlyCommand,
  newId,
  sanitizeNote,
} from '../src/index.js';

function roundTrip(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value)) as unknown;
}

describe('utils: newId and sanitizeNote', () => {
  it('generates unique valid IDs <= 100 chars matching [A-Za-z0-9_.-]', () => {
    const seen = new Set<string>();
    const pattern = /^[A-Za-z0-9_.-]{1,100}$/;

    for (let i = 0; i < 200; i += 1) {
      const id = newId('req');
      expect(id).toMatch(pattern);
      expect(id.startsWith('req-')).toBe(true);
      expect(seen.has(id)).toBe(false);
      seen.add(id);
    }

    const bare = newId();
    expect(bare).toMatch(pattern);

    const sanitizedPrefix = newId('bad/prefix with spaces!@#');
    expect(sanitizedPrefix).toMatch(pattern);

    const longPrefix = newId('x'.repeat(120));
    expect(longPrefix).toMatch(pattern);
    expect(longPrefix.length).toBeLessThanOrEqual(100);
  });

  it('falls back cleanly when crypto.randomUUID is unavailable', () => {
    const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
    try {
      Object.defineProperty(globalThis, 'crypto', {
        configurable: true,
        value: undefined,
      });
      const id1 = newId('fallback');
      const id2 = newId('fallback');
      expect(id1).toMatch(/^[A-Za-z0-9_.-]{1,100}$/);
      expect(id2).toMatch(/^[A-Za-z0-9_.-]{1,100}$/);
      expect(id1).not.toBe(id2);
    } finally {
      if (originalDescriptor !== undefined) {
        Object.defineProperty(globalThis, 'crypto', originalDescriptor);
      }
    }
  });

  it('strips control chars, trims, and truncates notes', () => {
    const dirty = '\u0000  \u0007Need water\n\turgently!\u001F\u007F  ';
    expect(sanitizeNote(dirty)).toBe('Need waterurgently!');

    const longInput = `  ${'a'.repeat(300)}  `;
    expect(sanitizeNote(longInput)).toHaveLength(280);
    expect(sanitizeNote('  hello world  ', 5)).toBe('hello');
    expect(sanitizeNote('hello', 0)).toBe('');
  });
});

describe('geo and domain schema round-trips', () => {
  it('validates geo schemas', () => {
    const pt = { lat: 17.385, lng: 78.4867 };
    expect(LatLngSchema.parse(roundTrip(pt))).toEqual(pt);

    const poly = [
      { lat: 17.36, lng: 78.46 },
      { lat: 17.37, lng: 78.47 },
      { lat: 17.38, lng: 78.46 },
    ];
    expect(PolygonSchema.parse(roundTrip(poly))).toEqual(poly);
    expect(PolylinePointsSchema.parse(roundTrip(poly.slice(0, 2)))).toEqual(poly.slice(0, 2));
    expect(EncodedPolylineSchema.parse('obsiBo~d~M~rNnzDv|AozD')).toBe('obsiBo~d~M~rNnzDv|AozD');

    const bbox = { minLat: 17.2, maxLat: 17.7, minLng: 78.2, maxLng: 78.75 };
    expect(BoundingBoxSchema.parse(roundTrip(bbox))).toEqual(bbox);
  });

  it('validates all domain entity schemas via JSON round-trip', () => {
    expect(SupplyItemSchema.parse('water_l')).toBe('water_l');
    const stock = { water_l: 1200.5, food_kits: 400, med_kits: 150, generators: 4 };
    expect(SupplyStockSchema.parse(roundTrip(stock))).toEqual(stock);
    expect(SupplyItemsSchema.parse(roundTrip({ water_l: 500 }))).toEqual({ water_l: 500 });

    const zone = {
      id: 'musi-puranapul',
      name: 'Musi Puranapul',
      kind: 'river' as const,
      center: { lat: 17.369, lng: 78.47 },
      radiusM: 500,
      polygon: [
        { lat: 17.365, lng: 78.465 },
        { lat: 17.373, lng: 78.465 },
        { lat: 17.369, lng: 78.475 },
      ],
      cellId: 'cell-centre',
      vulnerability: 1 as const,
      illustrative: true,
    };
    expect(ZoneSchema.parse(roundTrip(zone))).toEqual(zone);

    const zoneState = {
      zoneId: 'musi-puranapul',
      rainMmH: 42,
      rain3hMm: 96,
      rain24hMm: 131,
      windKph: 38,
      dischargeRatio: 4.2,
      danger: 3 as const,
      dangerProbs: [0.02, 0.05, 0.13, 0.68, 0.12],
      closure: true,
      closureP: 0.88,
      rainTrend: 'rising' as const,
      source: 'clef-flash' as const,
      updatedSim: 1440,
    };
    expect(ZoneStateSchema.parse(roundTrip(zoneState))).toEqual(zoneState);

    const hazard = {
      id: 'haz-1',
      zoneId: 'musi-puranapul',
      polygon: zone.polygon,
      level: 3 as const,
      activatedSim: 1440,
      manual: false,
    };
    expect(HazardSchema.parse(roundTrip(hazard))).toEqual(hazard);

    const cell = {
      id: 'cell-centre',
      name: 'Centre',
      loc: { lat: 17.385, lng: 78.4867 },
      illustrative: true,
    };
    expect(WeatherCellSchema.parse(roundTrip(cell))).toEqual(cell);

    const obs = {
      cellId: 'cell-centre',
      rainMmH: 38.4,
      rainNext3hMm: 86.2,
      rain24hMm: 124.5,
      windKph: 34,
      windGustsKph: 48,
      rainTrend: 'rising' as const,
      observedAt: '2026-12-10T07:00:00Z',
      hourlyForecast: [{ time: '2026-12-10T08:00:00Z', rainMmH: 40, precipProb: 90, windKph: 35 }],
      stale: false,
    };
    expect(WeatherCellObsSchema.parse(roundTrip(obs))).toEqual(obs);

    const river = {
      stationId: 'musi-glofas',
      loc: { lat: 17.37, lng: 78.48 },
      dischargeM3s: 210,
      baselineMedianM3s: 45,
      dischargeRatio: 4.67,
      dailySeries: [{ date: '2026-12-10', dischargeM3s: 210 }],
      observedAt: '2026-12-10T07:00:00Z',
      stale: false,
    };
    expect(RiverObsSchema.parse(roundTrip(river))).toEqual(river);

    const depot = {
      id: 'dep-central-bolarum',
      name: 'Central Depot',
      loc: { lat: 17.47, lng: 78.51 },
      stock,
      reserved: { water_l: 200 },
      illustrative: true,
    };
    expect(DepotSchema.parse(roundTrip(depot))).toEqual(depot);

    const camp = {
      id: 'camp-mehdipatnam',
      name: 'Mehdipatnam Camp',
      loc: { lat: 17.395, lng: 78.43 },
      population: 1850,
      illustrative: true,
    };
    expect(CampSchema.parse(roundTrip(camp))).toEqual(camp);

    const req = {
      id: 'req-1',
      campId: 'camp-mehdipatnam',
      items: { water_l: 6000, food_kits: 200 },
      priority: 'high' as const,
      note: 'Urgent clean drinking water needed.',
      createdSim: 120,
      status: 'planned' as const,
    };
    expect(ReliefRequestSchema.parse(roundTrip(req))).toEqual(req);

    const po = {
      id: 'ord-1',
      requestId: 'req-1',
      campId: 'camp-mehdipatnam',
      lines: [{ depotId: 'dep-central-bolarum', item: 'water_l' as const, qty: 1200 }],
      shortfall: {},
      rationale: 'Split from central depot.',
      decisionId: 'dec-broker-1',
      planId: 'plan_b',
      etaMin: 45,
      fillPct: 100,
      status: 'planned' as const,
    };
    expect(PurchaseOrderSchema.parse(roundTrip(po))).toEqual(po);

    const veh = {
      id: 'veh-tanker-1',
      type: 'tanker' as const,
      capacity: { water_l: 10000 },
      homeDepotId: 'dep-central-bolarum',
      loc: { lat: 17.45, lng: 78.48 },
      state: 'enroute' as const,
      routeId: 'route-1',
      progressM: 2500,
      cargo: { water_l: 4800 },
      heading: 180,
      orderId: 'ord-1',
      targetCampId: 'camp-mehdipatnam',
      speedKph: 30,
      illustrative: true,
    };
    expect(VehicleSchema.parse(roundTrip(veh))).toEqual(veh);

    const route = {
      id: 'route-1',
      vehicleId: 'veh-tanker-1',
      fromId: 'dep-central-bolarum',
      toId: 'camp-mehdipatnam',
      polyline: 'obsiBo~d~MvyE~rN~xF?',
      distanceM: 14100,
      durationS: 1692,
      variant: 'detour' as const,
      source: 'baked' as const,
      hazardsHit: [],
    };
    expect(RoutePlanSchema.parse(roundTrip(route))).toEqual(route);
  });
});

describe('decision, event, world, and API schema round-trips', () => {
  it('validates DecisionRequest, QuestionSpec, Answer, DecisionResult, DecisionRecord, OverrideItem, SituationBrief', () => {
    const questions: Record<string, QuestionSpec> = {
      'musi-puranapul__danger': {
        type: 'score',
        instructions: 'Assess flood danger',
        criteria: ['Normal', 'Watch', 'Warning', 'Severe', 'Critical'],
      },
      'musi-puranapul__closure': {
        type: 'noul',
        instructions: 'Should relief vehicles be barred?',
      },
      storm_phase: {
        type: 'choice',
        instructions: 'Classify storm phase',
        criteria: { calm: 'Dry', building: 'Rising', peak: 'Peak', receding: 'Falling' },
      },
    };
    for (const q of Object.values(questions)) {
      expect(QuestionSpecSchema.parse(roundTrip(q))).toEqual(q);
    }

    const answers: Record<string, Answer> = {
      'musi-puranapul__danger': {
        type: 'score',
        level: 2.9,
        probs: [0.02, 0.05, 0.13, 0.68, 0.12],
        confidence: 0.8,
      },
      'musi-puranapul__closure': { type: 'noul', p: 0.85, confidence: 0.85 },
      storm_phase: {
        type: 'choice',
        top: 'building',
        probs: { calm: 0.05, building: 0.75, peak: 0.15, receding: 0.05 },
        confidence: 0.75,
      },
    };
    for (const a of Object.values(answers)) {
      expect(AnswerSchema.parse(roundTrip(a))).toEqual(a);
    }

    const reqObj: DecisionRequest = {
      purpose: 'sentinel',
      state: { zones: [{ id: 'musi-puranapul', rain_mm_h: 42 }] },
      questions,
      safeDefaults: { 'musi-puranapul__closure': true },
      rules: () => answers,
      highStakes: false,
      sessionId: 'sess-1',
    };
    expect(
      DecisionRequestPayloadSchema.parse(
        roundTrip({
          purpose: reqObj.purpose,
          state: reqObj.state,
          questions: reqObj.questions,
          safeDefaults: reqObj.safeDefaults,
          highStakes: reqObj.highStakes,
          sessionId: reqObj.sessionId,
        }),
      ),
    ).toMatchObject({ purpose: 'sentinel', sessionId: 'sess-1' });

    const result: DecisionResult = {
      id: 'dec-1',
      provider: 'clef-flash',
      answers,
      lowConfidence: [],
      cached: false,
      latencyMs: 112,
      usage: { inputTokens: 1200, neurons: 4.15 },
    };
    expect(DecisionResultSchema.parse(roundTrip(result))).toEqual(result);

    const record: DecisionRecord = {
      id: 'dec-1',
      purpose: 'sentinel',
      stateHash: 'sha256:abc123',
      ladder: ['clef-flash', 'clef'],
      provider: 'clef',
      answers,
      rulesBaseline: answers,
      lowConfidence: ['storm_phase'],
      escalatedFrom: ['clef-flash'],
      cached: false,
      latencyMs: 245,
      usage: { inputTokens: 1200, neurons: 26.2 },
      simTime: 1440,
    };
    expect(DecisionRecordSchema.parse(roundTrip(record))).toEqual(record);

    const override: OverrideItem = {
      id: 'ovr-1',
      decisionId: 'dec-1',
      questionId: 'needs_human',
      agent: 'commander',
      summary: 'Borderline underpass crossing',
      context: 'Begumpet underpass at 18 mm/h rising',
      options: ['approve_go', 'hold', 'reject'],
      probs: { approve_go: 0.35, hold: 0.4, reject: 0.25 },
      safeDefault: 'hold',
      status: 'pending',
      createdSim: 1460,
    };
    expect(OverrideItemSchema.parse(roundTrip(override))).toEqual(override);

    const brief = {
      headline: 'Storm escalating across Musi corridor',
      bullets: ['Musi Puranapul closed'],
      risks: ['Begumpet underpass borderline'],
      nextActions: ['Review pending override'],
      generatedSim: 1460,
      source: 'gemini-4-hydrogen' as const,
    };
    expect(SituationBriefSchema.parse(roundTrip(brief))).toEqual(brief);
  });

  it('validates all 18 AgentEvent types, HandoffPayload, BudgetSnapshot, KpiMetrics, WorldSnapshot', () => {
    const allEventTypes = [
      'weather.updated',
      'hazard.activated',
      'hazard.cleared',
      'order.requested',
      'order.planned',
      'dispatch.released',
      'vehicle.assigned',
      'route.blocked',
      'route.replanned',
      'vehicle.held',
      'vehicle.resumed',
      'delivery.completed',
      'override.requested',
      'override.resolved',
      'agent.handoff',
      'agent.error',
      'brief.generated',
      'budget.updated',
    ] as const;

    for (const eventType of allEventTypes) {
      expect(AgentEventTypeSchema.parse(eventType)).toBe(eventType);
      const ev: AgentEvent = {
        id: newId('ev'),
        seq: 1,
        simTime: 100,
        agent: 'sentinel',
        type: eventType,
        summary: `Event ${eventType}`,
        payload: { eventType },
      };
      expect(AgentEventSchema.parse(roundTrip(ev))).toEqual(ev);
    }

    expect(AgentRoleIdSchema.parse('sentinel')).toBe('sentinel');
    const systemAgent: AgentId = 'system';
    expect(AgentIdSchema.parse(systemAgent)).toBe('system');
    expect(AgentStatusSchema.parse('waiting_override')).toBe('waiting_override');

    const handoff = {
      from: 'broker' as const,
      to: 'commander' as const,
      reason: 'Order ready for release',
      entityId: 'ord-1',
    };
    expect(HandoffPayloadSchema.parse(roundTrip(handoff))).toEqual(handoff);

    const budget: BudgetSnapshot = {
      cfNeuronsUsed: 50,
      cfNeuronsCap: 8000,
      cfRemainingPct: 99.375,
      geminiDecisionsUsed: 1,
      geminiDecisionsCap: 10000,
      hydrogenCallsUsed: 2,
      hydrogenCallsCap: 20,
      mapsCallsUsed: 0,
      mapsCallsCap: 40,
      sessionDecisionsUsed: 5,
      sessionDecisionsCap: 400,
      updatedAt: '2026-12-10T07:00:00Z',
    };
    expect(BudgetSnapshotSchema.parse(roundTrip(budget))).toEqual(budget);

    const kpis = {
      requestsTotal: 3,
      ordersDelivered: 1,
      reroutesCount: 1,
      overridesTriggered: 1,
      overridesResolved: 1,
      hazardExposureSeconds: 0,
      splitOrdersCount: 1,
    };
    expect(KpiMetricsSchema.parse(roundTrip(kpis))).toEqual(kpis);

    const world: WorldSnapshot = createMockSnapshot('demo');
    expect(WorldSnapshotSchema.parse(roundTrip(world))).toEqual(world);
  });

  it('validates all Command variants, isDemoOnlyCommand, SseEvents, ApiErrorEnvelope, and REST schemas', () => {
    const commands: Command[] = [
      { type: 'pause' },
      { type: 'resume' },
      { type: 'speed', speed: 2 },
      { type: 'reset', scenarioId: 'cloudburst', seed: 42 },
      { type: 'set_rain', rainMmH: 45 },
      { type: 'inject_hazard', zoneId: 'musi-puranapul', level: 4 },
      { type: 'clear_hazard', zoneId: 'musi-puranapul' },
      {
        type: 'create_request',
        campId: 'camp-mehdipatnam',
        items: { water_l: 2000 },
        priority: 'critical',
        note: 'Need water urgently',
      },
      {
        type: 'resolve_override',
        overrideId: 'ovr-1',
        resolution: 'approved',
        resolvedBy: 'commander-ui',
      },
    ];

    for (const cmd of commands) {
      expect(CommandSchema.parse(roundTrip(cmd))).toEqual(cmd);
    }

    expect(DEMO_ONLY_COMMAND_TYPES).toEqual([
      'pause',
      'resume',
      'speed',
      'reset',
      'set_rain',
      'inject_hazard',
      'clear_hazard',
    ]);

    for (const cmd of commands) {
      const expectedDemoOnly = cmd.type !== 'create_request' && cmd.type !== 'resolve_override';
      expect(isDemoOnlyCommand(cmd)).toBe(expectedDemoOnly);
    }

    const errorEnvelope: ApiErrorEnvelope = {
      error: {
        code: 'DEMO_ONLY_COMMAND',
        message: 'Pause is only allowed in demo mode.',
        requestId: 'req-123',
        details: { command: 'pause' },
      },
    };
    expect(ApiErrorEnvelopeSchema.parse(roundTrip(errorEnvelope))).toEqual(errorEnvelope);
    expect(ErrorCodeSchema.parse('SESSION_NOT_FOUND')).toBe('SESSION_NOT_FOUND');

    const sseSnapshot: SseEvent = {
      event: 'snapshot',
      id: '0',
      data: createMockSnapshot('live'),
    };
    expect(SseEventSchema.parse(roundTrip(sseSnapshot))).toEqual(sseSnapshot);

    const sseTick: SseEvent = {
      event: 'tick',
      id: '1',
      data: {
        seq: 1,
        simTime: 20,
        vehicles: [
          {
            id: 'veh-tanker-1',
            lat: 17.47,
            lng: 78.51,
            heading: 90,
            state: 'enroute',
            progressM: 120,
          },
        ],
        zones: [{ id: 'musi-puranapul', danger: 1, closure: false }],
      },
    };
    expect(SseEventSchema.parse(roundTrip(sseTick))).toEqual(sseTick);

    expect(
      CreateSessionRequestSchema.parse(roundTrip({ mode: 'demo', scenarioId: 'cloudburst' })),
    ).toEqual({ mode: 'demo', scenarioId: 'cloudburst' });
    expect(
      CreateSessionResponseSchema.parse(roundTrip({ sessionId: 'sess-1', mode: 'live', seed: 1 })),
    ).toEqual({ sessionId: 'sess-1', mode: 'live', seed: 1 });
    expect(
      AppConfigResponseSchema.parse(
        roundTrip({ mapProvider: 'leaflet', modes: ['demo', 'live'], version: '0.1.0' }),
      ),
    ).toEqual({ mapProvider: 'leaflet', modes: ['demo', 'live'], version: '0.1.0' });
    expect(
      ScenarioMetaSchema.parse(
        roundTrip({
          id: 'cloudburst',
          name: 'Hyderabad Cloudburst',
          description: '60 sim-min storm',
          durationSimS: 3600,
        }),
      ),
    ).toMatchObject({ id: 'cloudburst', durationSimS: 3600 });
    expect(
      FieldReportRequestSchema.parse(
        roundTrip({ zoneId: 'begumpet-underpass', text: 'Water rising near flyover pillar 4' }),
      ),
    ).toMatchObject({ zoneId: 'begumpet-underpass' });
  });
});

describe('invalid input rejection', () => {
  it('rejects negative or non-integer stock values', () => {
    expect(() =>
      SupplyStockSchema.parse({ water_l: -1, food_kits: 10, med_kits: 5, generators: 1 }),
    ).toThrow();
    expect(() =>
      SupplyStockSchema.parse({ water_l: 100, food_kits: 2.5, med_kits: 5, generators: 1 }),
    ).toThrow();
    expect(() => SupplyItemsSchema.parse({ generators: -1 })).toThrow();
  });

  it('rejects invalid lat/lng and geometry shapes', () => {
    expect(() => LatLngSchema.parse({ lat: 91, lng: 78 })).toThrow();
    expect(() => LatLngSchema.parse({ lat: -91, lng: 78 })).toThrow();
    expect(() => LatLngSchema.parse({ lat: 17, lng: 181 })).toThrow();
    expect(() => LatLngSchema.parse({ lat: Number.NaN, lng: 78 })).toThrow();
    expect(() =>
      PolygonSchema.parse([
        { lat: 17.3, lng: 78.4 },
        { lat: 17.4, lng: 78.5 },
      ]),
    ).toThrow();
    expect(() => PolylinePointsSchema.parse([{ lat: 17.3, lng: 78.4 }])).toThrow();
    expect(() => EncodedPolylineSchema.parse('')).toThrow();
    expect(() =>
      BoundingBoxSchema.parse({ minLat: 18, maxLat: 17, minLng: 78, maxLng: 79 }),
    ).toThrow();
  });

  it('rejects danger=5 and invalid danger levels', () => {
    expect(() => DangerLevelSchema.parse(5)).toThrow();
    expect(() => DangerLevelSchema.parse(-1)).toThrow();
    expect(() => DangerLevelSchema.parse(2.5)).toThrow();
  });

  it('rejects notes longer than 280 chars', () => {
    const tooLong = 'x'.repeat(281);
    expect(() =>
      ReliefRequestSchema.parse({
        id: 'req-too-long',
        campId: 'camp-1',
        items: { water_l: 100 },
        priority: 'normal',
        note: tooLong,
        createdSim: 0,
      }),
    ).toThrow();
    expect(() =>
      CommandSchema.parse({
        type: 'create_request',
        campId: 'camp-1',
        items: { water_l: 100 },
        priority: 'normal',
        note: tooLong,
      }),
    ).toThrow();
    expect(() => FieldReportRequestSchema.parse({ text: tooLong })).toThrow();
  });

  it('rejects empty commands, error envelopes, and malformed decision payloads', () => {
    expect(() => CommandSchema.parse({})).toThrow();
    expect(() => CommandSchema.parse({ type: 'speed', speed: 3 })).toThrow();
    expect(() => ApiErrorEnvelopeSchema.parse({})).toThrow();
    expect(() =>
      ApiErrorEnvelopeSchema.parse({
        error: { code: 'BAD_REQUEST', message: '', requestId: 'req-1' },
      }),
    ).toThrow();
    expect(() =>
      DecisionRequestPayloadSchema.parse({
        purpose: 'sentinel',
        state: {},
        questions: {},
        safeDefaults: {},
      }),
    ).toThrow();
    expect(() =>
      DecisionRequestPayloadSchema.parse({
        purpose: 'sentinel',
        state: {},
        questions: {
          'bad/id': { type: 'noul', instructions: 'Test' },
        },
        safeDefaults: {},
      }),
    ).toThrow();
    expect(() =>
      SituationBriefSchema.parse({
        headline: 'H',
        bullets: ['1', '2', '3', '4', '5', '6'],
        risks: [],
        nextActions: [],
      }),
    ).toThrow();
  });
});
