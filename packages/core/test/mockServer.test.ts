import { describe, expect, it } from 'vitest';
import {
  AgentEventSchema,
  BudgetSnapshotSchema,
  MOCK_BUDGET_SNAPSHOT,
  MOCK_SSE_EVENTS,
  type SseEvent,
  SseEventSchema,
  WorldSnapshotSchema,
  createMockSnapshot,
  createMockSseStreamText,
  formatSseFrame,
} from '../src/index.js';

function parseSseStream(streamText: string): SseEvent[] {
  const blocks = streamText.split('\n\n').filter((b) => b.trim().length > 0);
  return blocks.map((block) => {
    let id: string | undefined;
    let eventName = '';
    let dataLine = '';

    for (const line of block.split('\n')) {
      if (line.startsWith('id: ')) {
        id = line.slice(4);
      } else if (line.startsWith('event: ')) {
        eventName = line.slice(7);
      } else if (line.startsWith('data: ')) {
        dataLine = line.slice(6);
      }
    }

    const parsedData: unknown = JSON.parse(dataLine);
    return SseEventSchema.parse({
      event: eventName,
      ...(id !== undefined ? { id } : {}),
      data: parsedData,
    });
  });
}

describe('mockServer fixtures', () => {
  it('builds valid demo and live WorldSnapshots that survive JSON round-trip', () => {
    const demo = createMockSnapshot('demo');
    const demoParsed = WorldSnapshotSchema.parse(JSON.parse(JSON.stringify(demo)) as unknown);
    expect(demoParsed.mode).toBe('demo');
    expect(demoParsed.scenarioId).toBe('cloudburst');
    expect(demoParsed.hazards.length).toBeGreaterThan(0);
    expect(demoParsed.overrides).toHaveLength(1);
    expect(demoParsed.brief).not.toBeNull();
    expect(demoParsed.agents).toHaveLength(4);

    const live = createMockSnapshot('live');
    const liveParsed = WorldSnapshotSchema.parse(JSON.parse(JSON.stringify(live)) as unknown);
    expect(liveParsed.mode).toBe('live');
    expect(liveParsed.stormPhase).toBe('calm');
    expect(liveParsed.hazards).toHaveLength(0);
    expect(liveParsed.overrides).toHaveLength(0);
    expect(liveParsed.brief).toBeNull();
  });

  it('validates MOCK_BUDGET_SNAPSHOT', () => {
    const parsed = BudgetSnapshotSchema.parse(
      JSON.parse(JSON.stringify(MOCK_BUDGET_SNAPSHOT)) as unknown,
    );
    expect(parsed.cfRemainingPct).toBeGreaterThan(0);
    expect(parsed.cfRemainingPct).toBeLessThanOrEqual(100);
  });

  it('includes snapshot, tick, budget, and all key agent_event kinds in MOCK_SSE_EVENTS', () => {
    const eventNames = new Set(MOCK_SSE_EVENTS.map((ev) => ev.event));
    expect(eventNames).toEqual(new Set(['snapshot', 'tick', 'agent_event', 'budget']));

    const agentEventTypes = new Set(
      MOCK_SSE_EVENTS.filter(
        (ev): ev is Extract<SseEvent, { event: 'agent_event' }> => ev.event === 'agent_event',
      ).map((ev) => {
        AgentEventSchema.parse(ev.data);
        return ev.data.type;
      }),
    );

    expect(agentEventTypes.has('weather.updated')).toBe(true);
    expect(agentEventTypes.has('hazard.activated')).toBe(true);
    expect(agentEventTypes.has('order.requested')).toBe(true);
    expect(agentEventTypes.has('order.planned')).toBe(true);
    expect(agentEventTypes.has('route.blocked')).toBe(true);
    expect(agentEventTypes.has('route.replanned')).toBe(true);
    expect(agentEventTypes.has('agent.handoff')).toBe(true);
    expect(agentEventTypes.has('override.requested')).toBe(true);
    expect(agentEventTypes.has('brief.generated')).toBe(true);
  });

  it('formats and parses the full mock SSE stream cleanly', () => {
    const first = MOCK_SSE_EVENTS[0];
    expect(first).toBeDefined();
    if (first !== undefined) {
      const frame = formatSseFrame(first);
      expect(frame.endsWith('\n\n')).toBe(true);
      expect(frame).toContain('event: snapshot\n');
    }

    const streamText = createMockSseStreamText();
    const reparsed = parseSseStream(streamText);
    expect(reparsed).toHaveLength(MOCK_SSE_EVENTS.length);
    expect(reparsed).toEqual(MOCK_SSE_EVENTS);
  });
});
