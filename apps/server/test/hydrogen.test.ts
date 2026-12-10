import { describe, expect, it, vi } from 'vitest';
import {
  createHydrogenClient,
  hashHydrogenInput,
  HYDROGEN_ENDPOINT,
  HYDROGEN_MODEL,
  HYDROGEN_OUTPUT_JSON_SCHEMA,
  HydrogenClient,
  HydrogenTextOutputSchema,
  normalizeForHash,
  sanitizePlainText,
  type BriefInput,
  type HydrogenBudgetHook,
  type HydrogenLogger,
  type PoRationaleInput,
} from '../src/providers/hydrogen.js';

const TEST_API_KEY = 'test-hydrogen-key-001';

function makeBriefInput(overrides: Partial<BriefInput> = {}): BriefInput {
  return {
    mode: 'demo',
    simTimeLabel: 't+24m',
    activeHazards: [
      { zoneId: 'musi-puranapul', level: 3 },
      { zoneId: 'mehdipatnam-underpass', level: 2 },
    ],
    pendingOrders: 2,
    activeDeliveries: 3,
    completedDeliveries: 1,
    pendingOverrides: 1,
    topRisk: 'Musi river ratio rising above 4.2 near Puranapul bridge',
    weatherSummary: 'Heavy convective rain at 42 mm/h across central Hyderabad',
    ...overrides,
  };
}

function makePoInput(overrides: Partial<PoRationaleInput> = {}): PoRationaleInput {
  return {
    requestId: 'req-001',
    campName: 'Camp Mehdipatnam',
    priority: 'high',
    lines: [
      { depotId: 'dep-central-bolarum', item: 'water_l', qty: 400 },
      { depotId: 'dep-north-medchal', item: 'water_l', qty: 600 },
    ],
    shortfallCount: 0,
    hazardExposure: 'low',
    etaMin: 24,
    ...overrides,
  };
}

function makeInteractionsStepsResponse(payload: unknown): Response {
  return new Response(
    JSON.stringify({
      id: 'int_123',
      status: 'completed',
      steps: [
        {
          type: 'thought',
          signature: 'sig_abc',
          summary: 'Summarizing flood state.',
        },
        {
          type: 'model_output',
          content: [
            {
              type: 'text',
              text: JSON.stringify(payload),
            },
          ],
        },
      ],
    }),
    {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    },
  );
}

describe('HydrogenClient (gemini-4-hydrogen)', () => {
  it('sends the official Interactions API request and parses writeBrief response', async () => {
    const capturedCalls: Array<{
      url: string;
      method: string | undefined;
      headers: Headers;
      body: Record<string, unknown>;
    }> = [];

    const stubFetch: typeof fetch = (input, init) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const headers = new Headers(init?.headers);
      const parsedBody = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as Record<
        string,
        unknown
      >;
      capturedCalls.push({ url, method: init?.method, headers, body: parsedBody });

      return Promise.resolve(
        makeInteractionsStepsResponse({
          headline: 'Musi Puranapul at Level 3; 3 relief convoys active',
          bullets: [
            'Heavy rainfall 42 mm/h driving Musi river surge.',
            'Two relief orders queued with one override awaiting review.',
          ],
          risks: ['Bridge approach inundation near Puranapul'],
          nextActions: ['Resolve pending Begumpet override item'],
        }),
      );
    };

    const client = createHydrogenClient({
      apiKey: TEST_API_KEY,
      fetchImpl: stubFetch,
    });

    expect(client).toBeInstanceOf(HydrogenClient);

    const result = await client.writeBrief(makeBriefInput(), { sessionId: 'sess-alpha' });

    expect(capturedCalls).toHaveLength(1);
    const call = capturedCalls[0];
    expect(call).toBeDefined();
    expect(call?.url).toBe(HYDROGEN_ENDPOINT);
    expect(call?.method).toBe('POST');
    expect(call?.headers.get('x-goog-api-key')).toBe(TEST_API_KEY);
    expect(call?.headers.get('content-type')).toBe('application/json');

    expect(call?.body.model).toBe(HYDROGEN_MODEL);
    expect(call?.body.store).toBe(false);
    expect(call?.body.generation_config).toEqual({
      thinking_level: 'low',
      max_output_tokens: 1024,
    });
    expect(call?.body.response_format).toEqual({
      type: 'text',
      mime_type: 'application/json',
      schema: HYDROGEN_OUTPUT_JSON_SCHEMA,
    });

    expect(result).toMatchObject({
      headline: 'Musi Puranapul at Level 3; 3 relief convoys active',
      bullets: [
        'Heavy rainfall 42 mm/h driving Musi river surge.',
        'Two relief orders queued with one override awaiting review.',
      ],
      risks: ['Bridge approach inundation near Puranapul'],
      nextActions: ['Resolve pending Begumpet override item'],
      source: 'gemini-4-hydrogen',
      cached: false,
    });
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it('supports writePoRationale across outputs, output_text, and candidates response envelopes', async () => {
    const envelopes = [
      {
        outputs: [
          {
            text: JSON.stringify({
              headline: 'Split water dispatch across Central and North depots',
              bullets: ['400 L from Central Bolarum plus 600 L from North Medchal'],
              risks: ['Minor ponding along NH44 corridor'],
              nextActions: ['Dispatch tanker convoy via safe bypass'],
            }),
          },
        ],
      },
      {
        output_text: JSON.stringify({
          headline: 'Direct single-depot food dispatch to Camp Uppal',
          bullets: ['300 food kits allocated from East Ghatkesar'],
          risks: ['Uppal nala under watch'],
          nextActions: ['Verify vehicle departure clearance'],
        }),
      },
      {
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    headline: 'Emergency med-kit dispatch via Medvan-1',
                    bullets: ['150 med kits loaded with 18 min ETA'],
                    risks: ['Zero active hazard intersection'],
                    nextActions: ['Monitor delivery completion'],
                  }),
                },
              ],
            },
          },
        ],
      },
    ];

    let index = 0;
    const stubFetch: typeof fetch = () => {
      const payload = envelopes[index] ?? {};
      index += 1;
      return Promise.resolve(
        new Response(JSON.stringify(payload), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    };

    const client = createHydrogenClient({ apiKey: TEST_API_KEY, fetchImpl: stubFetch });

    const r1 = await client.writePoRationale(makePoInput({ requestId: 'req-1' }));
    expect(r1.source).toBe('gemini-4-hydrogen');
    expect(r1.cached).toBe(false);
    expect(r1.rationale.length).toBeLessThanOrEqual(280);
    expect(r1.rationale).toContain('Split water dispatch across Central and North depots');
    expect(r1.structured.bullets).toHaveLength(1);

    const r2 = await client.writePoRationale(makePoInput({ requestId: 'req-2' }));
    expect(r2.source).toBe('gemini-4-hydrogen');
    expect(r2.structured.headline).toBe('Direct single-depot food dispatch to Camp Uppal');

    const r3 = await client.writePoRationale(makePoInput({ requestId: 'req-3' }));
    expect(r3.source).toBe('gemini-4-hydrogen');
    expect(r3.structured.headline).toBe('Emergency med-kit dispatch via Medvan-1');
  });

  it('caches by normalized SHA-256 hash without consuming session cap or budget on cache hit', async () => {
    const fetchSpy = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        makeInteractionsStepsResponse({
          headline: 'Normalized brief cached cleanly',
          bullets: ['Single upstream request made'],
          risks: ['None'],
          nextActions: ['Continue monitoring'],
        }),
      ),
    );

    const canSpendSpy = vi.fn(() => true);
    const recordSpy = vi.fn();
    const budgetHook: HydrogenBudgetHook = {
      canSpend: canSpendSpy,
      record: recordSpy,
    };

    const client = createHydrogenClient({
      apiKey: TEST_API_KEY,
      fetchImpl: fetchSpy,
      budgetHook,
    });

    const first = await client.writeBrief(
      {
        mode: 'live',
        pendingOrders: 1,
        activeDeliveries: 2,
        completedDeliveries: 0,
        pendingOverrides: 0,
        activeHazards: [{ zoneId: 'musi-attapur', level: 2.04 }],
        simTimeLabel: 't+10m',
      },
      { sessionId: 'sess-cache' },
    );

    expect(first.source).toBe('gemini-4-hydrogen');
    expect(first.cached).toBe(false);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(canSpendSpy).toHaveBeenCalledTimes(1);
    expect(recordSpy).toHaveBeenCalledTimes(1);
    expect(client.getSessionCallCount('sess-cache')).toBe(1);

    // Same normalized values (2.01 rounds to 2.0 like 2.04; object keys reordered)
    const second = await client.writeBrief(
      {
        simTimeLabel: 't+10m',
        activeHazards: [{ level: 2.01, zoneId: 'musi-attapur' }],
        pendingOverrides: 0,
        completedDeliveries: 0,
        activeDeliveries: 2,
        pendingOrders: 1,
        mode: 'live',
      },
      { sessionId: 'sess-cache' },
    );

    expect(second.source).toBe('cached');
    expect(second.cached).toBe(true);
    expect(second.latencyMs).toBe(0);
    expect(second.headline).toBe('Normalized brief cached cleanly');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(canSpendSpy).toHaveBeenCalledTimes(1);
    expect(recordSpy).toHaveBeenCalledTimes(1);
    expect(client.getSessionCallCount('sess-cache')).toBe(1);

    // Verify helper normalization determinism directly
    const hashA = hashHydrogenInput('po_rationale', { a: 1.24, b: { y: 2.04, x: 'ok' } });
    const hashB = hashHydrogenInput('po_rationale', { b: { x: 'ok', y: 2.01 }, a: 1.21 });
    expect(hashA).toBe(hashB);
    expect(normalizeForHash({ z: -0.01, a: 3.16 })).toEqual({ a: 3.2, z: 0 });
  });

  it('evicts least-recently-used entries when maxCacheEntries is exceeded', async () => {
    let counter = 0;
    const fetchSpy = vi.fn<typeof fetch>(() => {
      counter += 1;
      return Promise.resolve(
        makeInteractionsStepsResponse({
          headline: `Brief #${String(counter)}`,
          bullets: ['ok'],
          risks: ['ok'],
          nextActions: ['ok'],
        }),
      );
    });

    const client = createHydrogenClient({
      apiKey: TEST_API_KEY,
      fetchImpl: fetchSpy,
      maxCacheEntries: 2,
    });

    await client.writeBrief(makeBriefInput({ pendingOrders: 1 }));
    await client.writeBrief(makeBriefInput({ pendingOrders: 2 }));
    // Touch entry 1 so entry 2 becomes LRU
    const hit1 = await client.writeBrief(makeBriefInput({ pendingOrders: 1 }));
    expect(hit1.cached).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    // Insert entry 3 -> evicts entry 2
    await client.writeBrief(makeBriefInput({ pendingOrders: 3 }));
    expect(fetchSpy).toHaveBeenCalledTimes(3);

    // Entry 1 is still cached, entry 2 was evicted and requires fetch
    const stillCached1 = await client.writeBrief(makeBriefInput({ pendingOrders: 1 }));
    expect(stillCached1.cached).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(3);

    const refetched2 = await client.writeBrief(makeBriefInput({ pendingOrders: 2 }));
    expect(refetched2.cached).toBe(false);
    expect(fetchSpy).toHaveBeenCalledTimes(4);
  });

  it('enforces default <= 20 calls per session and falls back to template on 21st call', async () => {
    const fetchSpy = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        makeInteractionsStepsResponse({
          headline: 'Generated operational brief',
          bullets: ['Bullet'],
          risks: ['Risk'],
          nextActions: ['Action'],
        }),
      ),
    );

    const client = createHydrogenClient({
      apiKey: TEST_API_KEY,
      fetchImpl: fetchSpy,
    });

    for (let i = 1; i <= 20; i += 1) {
      const res = await client.writeBrief(makeBriefInput({ pendingOrders: i }), {
        sessionId: 'sess-cap',
      });
      expect(res.source).toBe('gemini-4-hydrogen');
      expect(res.cached).toBe(false);
    }

    expect(fetchSpy).toHaveBeenCalledTimes(20);
    expect(client.getSessionCallCount('sess-cap')).toBe(20);

    // 21st distinct uncached call must NOT call fetch and must return template fallback
    const twentyFirst = await client.writeBrief(makeBriefInput({ pendingOrders: 21 }), {
      sessionId: 'sess-cap',
    });
    expect(twentyFirst.source).toBe('template');
    expect(twentyFirst.cached).toBe(false);
    expect(twentyFirst.headline.length).toBeGreaterThan(0);
    expect(fetchSpy).toHaveBeenCalledTimes(20);

    // Previously cached item in same session still hits cache
    const cachedReplay = await client.writeBrief(makeBriefInput({ pendingOrders: 1 }), {
      sessionId: 'sess-cap',
    });
    expect(cachedReplay.source).toBe('cached');
    expect(cachedReplay.cached).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(20);

    // Separate session has its own 20-call quota
    const otherSession = await client.writeBrief(makeBriefInput({ pendingOrders: 99 }), {
      sessionId: 'sess-other',
    });
    expect(otherSession.source).toBe('gemini-4-hydrogen');
    expect(fetchSpy).toHaveBeenCalledTimes(21);
  });

  it('respects budgetHook denial and falls back to template without invoking fetch', async () => {
    const fetchSpy = vi.fn<typeof fetch>();
    const recordSpy = vi.fn();
    const budgetHook: HydrogenBudgetHook = {
      canSpend: () => false,
      record: recordSpy,
    };

    const client = createHydrogenClient({
      apiKey: TEST_API_KEY,
      fetchImpl: fetchSpy,
      budgetHook,
    });

    const result = await client.writePoRationale(makePoInput(), { sessionId: 'sess-budget' });
    expect(result.source).toBe('template');
    expect(result.cached).toBe(false);
    expect(result.rationale).toContain('HIGH PO for Camp Mehdipatnam');
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(recordSpy).not.toHaveBeenCalled();
  });

  it('falls back gracefully to template on missing API key, HTTP 500, timeout, network error, and malformed JSON', async () => {
    const fetchSpy = vi.fn<typeof fetch>();

    // 1. Missing API key
    const noKeyClient = createHydrogenClient({ fetchImpl: fetchSpy });
    const noKeyBrief = await noKeyClient.writeBrief(makeBriefInput());
    expect(noKeyBrief.source).toBe('template');
    expect(noKeyBrief.cached).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();

    // 2. Upstream HTTP 500
    const serverErrClient = createHydrogenClient({
      apiKey: TEST_API_KEY,
      fetchImpl: () => Promise.resolve(new Response('Internal Error', { status: 500 })),
    });
    const errBrief = await serverErrClient.writeBrief(makeBriefInput());
    expect(errBrief.source).toBe('template');
    expect(errBrief.headline).toContain('active flood hazard');

    // 3. Timeout via AbortController
    const slowClient = createHydrogenClient({
      apiKey: TEST_API_KEY,
      timeoutMs: 25,
      fetchImpl: (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const abortErr = new Error('The operation was aborted');
            abortErr.name = 'AbortError';
            reject(abortErr);
          });
        }),
    });
    const timedOutPo = await slowClient.writePoRationale(makePoInput());
    expect(timedOutPo.source).toBe('template');
    expect(timedOutPo.rationale.length).toBeLessThanOrEqual(280);

    // 4. Network rejection
    const offlineClient = createHydrogenClient({
      apiKey: TEST_API_KEY,
      fetchImpl: () => Promise.reject(new Error('ECONNREFUSED')),
    });
    const offlineBrief = await offlineClient.writeBrief(makeBriefInput());
    expect(offlineBrief.source).toBe('template');

    // 5. Malformed JSON from model
    const badJsonClient = createHydrogenClient({
      apiKey: TEST_API_KEY,
      fetchImpl: () =>
        Promise.resolve(
          new Response(
            JSON.stringify({
              steps: [
                {
                  type: 'model_output',
                  content: [{ type: 'text', text: '{ not valid json' }],
                },
              ],
            }),
            { status: 200 },
          ),
        ),
    });
    const badJsonBrief = await badJsonClient.writeBrief(makeBriefInput());
    expect(badJsonBrief.source).toBe('template');

    // 6. Schema-invalid JSON (missing required fields / empty headline after stripping)
    const badSchemaClient = createHydrogenClient({
      apiKey: TEST_API_KEY,
      fetchImpl: () =>
        Promise.resolve(
          makeInteractionsStepsResponse({
            headline: '<script>alert(1)</script>   ',
            bullets: [],
            risks: [],
            nextActions: [],
          }),
        ),
    });
    const badSchemaBrief = await badSchemaClient.writeBrief(makeBriefInput());
    expect(badSchemaBrief.source).toBe('template');
  });

  it('does not cache template fallbacks and recovers on subsequent healthy response', async () => {
    let fail = true;
    const fetchSpy = vi.fn<typeof fetch>(() => {
      if (fail) {
        return Promise.resolve(new Response('error', { status: 503 }));
      }
      return Promise.resolve(
        makeInteractionsStepsResponse({
          headline: 'Recovered live Hydrogen brief',
          bullets: ['All systems nominal'],
          risks: ['None'],
          nextActions: ['Continue'],
        }),
      );
    });

    const client = createHydrogenClient({ apiKey: TEST_API_KEY, fetchImpl: fetchSpy });
    const input = makeBriefInput();

    const first = await client.writeBrief(input);
    expect(first.source).toBe('template');

    fail = false;
    const second = await client.writeBrief(input);
    expect(second.source).toBe('gemini-4-hydrogen');
    expect(second.headline).toBe('Recovered live Hydrogen brief');
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('strips HTML tags and ASCII control characters and clamps all output arrays and lengths', async () => {
    const longText = (prefix: string, len: number): string => `${prefix} ${'x'.repeat(len)}`;

    const client = createHydrogenClient({
      apiKey: TEST_API_KEY,
      fetchImpl: () =>
        Promise.resolve(
          makeInteractionsStepsResponse({
            headline: `<b>Flood</b>\u0000\u0007\nAlert   ${longText('H', 200)}`,
            bullets: [
              `<script>alert(1)</script><b>Bullet 1</b>\t\u001f ${longText('B1', 240)}`,
              '<div>Bullet 2</div>',
              'Bullet 3',
              'Bullet 4',
              'Bullet 5',
              'Bullet 6 should be dropped',
            ],
            risks: [
              '<img src=x onerror=alert(1)>Risk 1\u007f   extra',
              longText('Risk 2', 240),
              'Risk 3',
              'Risk 4 should be dropped',
            ],
            nextActions: [
              '<a href="x">Action 1</a>\u0002',
              longText('Action 2', 240),
              'Action 3',
              'Action 4 should be dropped',
            ],
          }),
        ),
    });

    const brief = await client.writeBrief(makeBriefInput());
    expect(brief.source).toBe('gemini-4-hydrogen');
    expect(brief.headline.length).toBeLessThanOrEqual(140);
    expect(brief.headline).toMatch(/^Flood Alert H/);
    expect(brief.headline).not.toMatch(/[<>]/);
    expect(brief.headline).not.toContain('\u0000');
    expect(brief.headline).not.toContain('\u0007');

    expect(brief.bullets).toHaveLength(5);
    for (const bullet of brief.bullets) {
      expect(bullet.length).toBeLessThanOrEqual(200);
      expect(bullet).not.toMatch(/[<>]/);
    }
    expect(brief.bullets[0]).not.toContain('alert(1)');
    expect(brief.bullets[1]).toBe('Bullet 2');

    expect(brief.risks).toHaveLength(3);
    for (const risk of brief.risks) {
      expect(risk.length).toBeLessThanOrEqual(200);
      expect(risk).not.toMatch(/[<>]/);
    }

    expect(brief.nextActions).toHaveLength(3);
    for (const action of brief.nextActions) {
      expect(action.length).toBeLessThanOrEqual(200);
      expect(action).not.toMatch(/[<>]/);
    }

    const po = await client.writePoRationale(
      makePoInput({
        campName: '<b>Camp\u0007 Attack</b><script>bad()</script>',
      }),
    );
    expect(po.rationale.length).toBeLessThanOrEqual(280);
    expect(po.rationale).not.toMatch(/[<>]/);

    // Direct schema & sanitizer checks
    expect(sanitizePlainText('  <span>Hi</span>\u0000\t\n  there  ')).toBe('Hi there');
    const parsed = HydrogenTextOutputSchema.parse({
      headline: `<i>${'a'.repeat(160)}</i>`,
      bullets: ['1', '2', '3', '4', '5', '6'],
      risks: ['r1', 'r2', 'r3', 'r4'],
      nextActions: ['n1', 'n2', 'n3', 'n4'],
    });
    expect(parsed.headline.length).toBe(140);
    expect(parsed.bullets).toHaveLength(5);
    expect(parsed.risks).toHaveLength(3);
    expect(parsed.nextActions).toHaveLength(3);
  });

  it('sanitizes untrusted input fields before sending to Hydrogen and in template fallback, and never logs apiKey', async () => {
    const loggedRecords: Array<{ level: string; message: string; meta?: Record<string, unknown> }> =
      [];
    const logger: HydrogenLogger = {
      debug: (message, meta) => {
        loggedRecords.push({ level: 'debug', message, ...(meta ? { meta } : {}) });
      },
      info: (message, meta) => {
        loggedRecords.push({ level: 'info', message, ...(meta ? { meta } : {}) });
      },
      warn: (message, meta) => {
        loggedRecords.push({ level: 'warn', message, ...(meta ? { meta } : {}) });
      },
      error: (message, meta) => {
        loggedRecords.push({ level: 'error', message, ...(meta ? { meta } : {}) });
      },
    };

    const capturedBodies: string[] = [];
    let shouldFail = false;

    const stubFetch: typeof fetch = (_input, init) => {
      if (typeof init?.body === 'string') {
        capturedBodies.push(init.body);
      }
      if (shouldFail) {
        return Promise.resolve(new Response('error', { status: 500 }));
      }
      return Promise.resolve(
        makeInteractionsStepsResponse({
          headline: 'Sanitized input processed',
          bullets: ['Safe text'],
          risks: ['None'],
          nextActions: ['Proceed'],
        }),
      );
    };

    const client = createHydrogenClient({
      apiKey: TEST_API_KEY,
      fetchImpl: stubFetch,
      logger,
    });

    const dirtyPo = makePoInput({
      requestId: 'req-\u0007<b>1</b>',
      campName: '<script>steal()</script>Camp <b>Uppal</b>\u001f',
      hazardExposure: '<b>high</b>\n\u0000',
      lines: [{ depotId: '<i>dep-1</i>', item: 'water_l\u0008', qty: 200 }],
    });

    await client.writePoRationale(dirtyPo);
    expect(capturedBodies).toHaveLength(1);
    const sentPrompt = capturedBodies[0] ?? '';
    expect(sentPrompt).not.toContain('<script>');
    expect(sentPrompt).not.toContain('steal()');
    expect(sentPrompt).not.toContain('<b>');
    expect(sentPrompt).not.toContain('\u0007');
    expect(sentPrompt).toContain('Camp Uppal');

    // Trigger template fallback with dirty input and upstream 500
    shouldFail = true;
    const fallbackPo = await client.writePoRationale(
      makePoInput({
        requestId: 'req-2',
        campName: '<img src=x>Camp <b>Malakpet</b>\u0007',
      }),
    );
    expect(fallbackPo.source).toBe('template');
    expect(fallbackPo.rationale).toContain('Camp Malakpet');
    expect(fallbackPo.rationale).not.toMatch(/[<>]/);
    expect(fallbackPo.rationale).not.toContain('\u0007');

    // Verify API key was never logged in any log event
    const serializedLogs = JSON.stringify(loggedRecords);
    expect(serializedLogs).not.toContain(TEST_API_KEY);
    expect(loggedRecords.length).toBeGreaterThanOrEqual(2);
  });
});
