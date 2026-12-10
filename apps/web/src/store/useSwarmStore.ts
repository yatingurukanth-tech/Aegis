import { create } from 'zustand';
import {
  createMockBudget,
  createMockEvents,
  createMockSnapshot,
  createMockTick,
} from '../lib/mockSse.js';
import {
  normalizeBudgetSnapshot,
  normalizeSituationBrief,
  normalizeWorldSnapshot,
} from '../lib/normalizeSnapshot.js';
import { SseClient } from '../lib/sse.js';
import { applyOfflineCommand } from './offlineCommands.js';
import type {
  AgentEvent,
  AppConfig,
  AppMode,
  BudgetSnapshot,
  SessionCommand,
  SseTickPayload,
  UserRole,
  WorldSnapshot,
} from '../types/contracts.js';

export type MobileTab = 'map' | 'swarm' | 'dispatch' | 'timeline';

export interface SelectedEntity {
  kind: 'zone' | 'vehicle' | 'depot' | 'camp';
  id: string;
}

export interface SwarmState {
  mode: AppMode;
  scenarioId: string;
  sessionId: string | null;
  connectionState: 'connecting' | 'connected' | 'reconnecting' | 'error';
  usingMock: boolean;
  role: UserRole;
  config: AppConfig;
  snapshot: WorldSnapshot | null;
  events: AgentEvent[];
  budget: BudgetSnapshot;
  selectedEntity: SelectedEntity | null;
  inspectedDecisionId: string | null;
  activeMobileTab: MobileTab;
  overrideDrawerOpen: boolean;
  briefLoading: boolean;
  lastError: string | null;

  setRole: (role: UserRole) => void;
  setScenarioId: (scenarioId: string) => void;
  setActiveMobileTab: (tab: MobileTab) => void;
  setOverrideDrawerOpen: (open: boolean) => void;
  selectEntity: (entity: SelectedEntity | null) => void;
  inspectDecision: (decisionId: string | null) => void;
  clearError: () => void;
  applySnapshot: (snapshot: WorldSnapshot) => void;
  applyTick: (tick: SseTickPayload) => void;
  applyAgentEvent: (event: AgentEvent) => void;
  applyBudget: (budget: BudgetSnapshot) => void;
  initSession: (mode: AppMode, scenarioId?: string) => Promise<void>;
  recreateSession: () => Promise<void>;
  sendCommand: (cmd: SessionCommand) => Promise<void>;
  generateBrief: () => Promise<void>;
  cleanup: () => void;
}

const DEFAULT_BUDGET: BudgetSnapshot = {
  cfNeuronsUsed: 0,
  cfNeuronsCap: 8000,
  geminiDecisionsUsed: 0,
  geminiDecisionsCap: 1000,
  hydrogenCallsUsed: 0,
  hydrogenCallsCap: 20,
  mapsCallsUsed: 0,
  mapsCallsCap: 40,
  sessionCallsUsed: 0,
  sessionCallsCap: 400,
};

interface SessionTransport {
  controller: AbortController;
  stream?: SseClient;
  offlineTimer?: ReturnType<typeof setInterval>;
}

let activeTransport: SessionTransport | null = null;
let consecutiveRecreates = 0;
const MAX_CONSECUTIVE_RECREATES = 2;

const SNAPSHOT_SYNC_EVENTS = new Set<AgentEvent['type']>([
  'hazard.activated',
  'hazard.cleared',
  'order.requested',
  'order.planned',
  'route.blocked',
  'route.replanned',
  'vehicle.assigned',
  'vehicle.held',
  'vehicle.resumed',
  'dispatch.released',
  'delivery.completed',
  'override.requested',
  'override.resolved',
  'brief.generated',
]);

function stopActiveTransport(): void {
  const previous = activeTransport;
  activeTransport = null;
  previous?.controller.abort();
  previous?.stream?.close();
  if (previous?.offlineTimer !== undefined) clearInterval(previous.offlineTimer);
}

function sessionUrl(sessionId: string, endpoint: string): string {
  return `/api/sessions/${encodeURIComponent(sessionId)}/${endpoint}`;
}

async function readApiError(response: Response, fallback: string): Promise<string> {
  const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
  return body?.error?.message ?? `${fallback} (${String(response.status)})`;
}

export const useSwarmStore = create<SwarmState>((set, get) => ({
  mode: 'demo',
  scenarioId: 'cloudburst',
  sessionId: null,
  connectionState: 'connecting',
  usingMock: false,
  role: 'commander',
  config: { mapProvider: 'leaflet', modes: ['demo', 'live'] },
  snapshot: null,
  events: [],
  budget: DEFAULT_BUDGET,
  selectedEntity: null,
  inspectedDecisionId: null,
  activeMobileTab: 'map',
  overrideDrawerOpen: false,
  briefLoading: false,
  lastError: null,

  setRole: (role) => {
    set({ role });
  },
  setScenarioId: (scenarioId) => {
    set({ scenarioId });
  },
  setActiveMobileTab: (activeMobileTab) => {
    set({ activeMobileTab });
  },
  setOverrideDrawerOpen: (overrideDrawerOpen) => {
    set({ overrideDrawerOpen });
  },
  selectEntity: (selectedEntity) => {
    set({ selectedEntity });
  },
  inspectDecision: (inspectedDecisionId) => {
    set({ inspectedDecisionId });
  },
  clearError: () => {
    set({ lastError: null });
  },

  applySnapshot: (rawSnapshot) => {
    const snapshot = normalizeWorldSnapshot(rawSnapshot, get().budget);
    set({
      snapshot,
      budget: snapshot.budget,
      sessionId: snapshot.sessionId,
      mode: snapshot.mode,
      scenarioId: snapshot.scenarioId,
    });
  },

  applyTick: (tick) => {
    set((state) => {
      if (!state.snapshot) return state;
      const nextZones = { ...state.snapshot.zoneStates };
      for (const z of tick.zones) {
        const existing = nextZones[z.id];
        if (existing) {
          nextZones[z.id] = {
            ...existing,
            danger: z.danger,
            closure: z.closure,
            ...(z.rainMmH !== undefined ? { rainMmH: z.rainMmH } : {}),
            ...(z.dischargeRatio !== undefined ? { dischargeRatio: z.dischargeRatio } : {}),
            ...(z.source !== undefined ? { source: z.source } : {}),
            updatedSim: tick.simTime,
          };
        }
      }

      const vehicleMap = new Map(tick.vehicles.map((v) => [v.id, v]));
      const nextVehicles = state.snapshot.vehicles.map((v) => {
        const upd = vehicleMap.get(v.id);
        if (!upd) return v;
        return {
          ...v,
          loc: { lat: upd.lat, lng: upd.lng },
          ...(upd.heading !== undefined ? { heading: upd.heading } : {}),
          state: upd.state,
          progressM: upd.progressM,
          ...(upd.routeId !== undefined ? { routeId: upd.routeId } : {}),
        };
      });

      return {
        snapshot: {
          ...state.snapshot,
          simTime: tick.simTime,
          running:
            tick.paused !== undefined ? !tick.paused : (tick.running ?? state.snapshot.running),
          speed: tick.speed ?? state.snapshot.speed,
          ...(tick.stormPhase !== undefined ? { stormPhase: tick.stormPhase } : {}),
          zoneStates: nextZones,
          vehicles: nextVehicles,
        },
      };
    });
  },

  applyAgentEvent: (event) => {
    set((state) => {
      const exists = state.events.some((e) => e.id === event.id);
      if (exists) return state;
      const nextEvents = [...state.events, event].slice(-200);
      return { events: nextEvents };
    });
  },

  applyBudget: (rawBudget) => {
    set((state) => {
      const budget = normalizeBudgetSnapshot(rawBudget, state.budget);
      return {
        budget,
        snapshot: state.snapshot ? { ...state.snapshot, budget } : null,
      };
    });
  },

  initSession: async (mode, scenarioIdArg) => {
    stopActiveTransport();
    const transport: SessionTransport = { controller: new AbortController() };
    activeTransport = transport;
    const { signal } = transport.controller;
    const isCurrent = () => activeTransport === transport;
    const scenarioId = scenarioIdArg ?? get().scenarioId;
    set({
      mode,
      scenarioId,
      connectionState: 'connecting',
      usingMock: false,
      sessionId: null,
      snapshot: null,
      events: [],
      budget: DEFAULT_BUDGET,
      selectedEntity: null,
      inspectedDecisionId: null,
      briefLoading: false,
      lastError: null,
    });

    // Fetch config before creating a session so a cancelled mount never
    // unnecessarily allocates a server session.
    try {
      const cfgRes = await fetch('/api/config', { signal });
      if (cfgRes.ok) {
        const config = (await cfgRes.json()) as AppConfig;
        if (isCurrent()) set({ config });
      }
    } catch {
      // Keep default config if the service is unavailable.
    }
    if (!isCurrent()) return;

    try {
      const res = await fetch('/api/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode, scenarioId }),
        signal,
      });
      if (!res.ok) throw new Error(await readApiError(res, 'Session creation failed'));

      const { sessionId, snapshot } = (await res.json()) as {
        sessionId: string;
        snapshot?: WorldSnapshot;
      };
      if (!isCurrent()) return;
      if (snapshot) get().applySnapshot(snapshot);
      set({ sessionId });

      let snapshotSequence = -1;
      let refreshPending = false;
      let refreshing = false;
      const refreshSnapshot = async (): Promise<void> => {
        refreshPending = true;
        if (refreshing) return;
        refreshing = true;
        try {
          // Changes that arrive during a fetch require one more snapshot.
          while (refreshPending && isCurrent()) {
            refreshPending = false;
            try {
              const requestedAtSequence = snapshotSequence;
              const res = await fetch(sessionUrl(sessionId, 'snapshot'), { signal });
              if (res.ok) {
                const fresh = (await res.json()) as WorldSnapshot;
                if (isCurrent() && snapshotSequence === requestedAtSequence) {
                  get().applySnapshot(fresh);
                }
              }
            } catch {
              // A later refresh or reconnect can restore the snapshot.
            }
          }
        } finally {
          refreshing = false;
        }
      };

      try {
        const budgetRes = await fetch('/api/budget', { signal });
        if (budgetRes.ok) {
          const budget = (await budgetRes.json()) as BudgetSnapshot;
          if (isCurrent()) get().applyBudget(budget);
        }
      } catch {
        // Budget will arrive via SSE.
      }
      if (!isCurrent()) return;

      transport.stream = new SseClient({
        url: sessionUrl(sessionId, 'stream'),
        onStateChange: (connectionState) => {
          if (isCurrent()) {
            if (connectionState === 'connected') consecutiveRecreates = 0;
            set({ connectionState });
          }
        },
        onSessionNotFound: () => {
          if (!isCurrent()) return;
          if (consecutiveRecreates >= MAX_CONSECUTIVE_RECREATES) {
            set({ lastError: 'Session stream unavailable after retries; refresh to reconnect.' });
            return;
          }
          consecutiveRecreates += 1;
          void get().recreateSession();
        },
        onMessage: (msg) => {
          if (!isCurrent()) return;
          try {
            const sequence = msg.id ? Number(msg.id) : Number.NaN;
            // The server sends current state before replaying missed frames.
            // Keep replayed history, but never apply older state over it.
            const replayed = Number.isFinite(sequence) && sequence <= snapshotSequence;
            if (msg.event === 'snapshot' && !replayed) {
              get().applySnapshot(JSON.parse(msg.data) as WorldSnapshot);
              snapshotSequence = Number.isFinite(sequence) ? sequence : -1;
            } else if (msg.event === 'tick' && !replayed) {
              get().applyTick(JSON.parse(msg.data) as SseTickPayload);
            } else if (msg.event === 'agent_event') {
              const event = JSON.parse(msg.data) as AgentEvent;
              get().applyAgentEvent(event);
              if (!replayed && SNAPSHOT_SYNC_EVENTS.has(event.type)) void refreshSnapshot();
            } else if (msg.event === 'budget' && !replayed) {
              get().applyBudget(JSON.parse(msg.data) as BudgetSnapshot);
            }
          } catch {
            // Ignore malformed SSE frames.
          }
        },
      });
      transport.stream.start();
    } catch (err) {
      if (!isCurrent()) return;
      const errMsg = err instanceof Error ? err.message : null;
      const snapshot = createMockSnapshot(mode, scenarioId);
      set({
        usingMock: true,
        connectionState: 'connected',
        snapshot,
        events: createMockEvents(mode),
        budget: createMockBudget(snapshot),
        sessionId: snapshot.sessionId,
        ...(errMsg && errMsg.includes('429') ? { lastError: errMsg } : {}),
      });
      transport.offlineTimer = setInterval(() => {
        const current = get().snapshot;
        if (current?.running) get().applyTick(createMockTick(current, 1));
      }, 500);
    }
  },

  recreateSession: async () => {
    const { mode, scenarioId } = get();
    await get().initSession(mode, scenarioId);
  },

  sendCommand: async (cmd) => {
    const { usingMock, sessionId, snapshot, mode } = get();
    if (
      mode === 'live' &&
      (cmd.type === 'pause' ||
        cmd.type === 'resume' ||
        cmd.type === 'speed' ||
        cmd.type === 'reset' ||
        cmd.type === 'set_rain' ||
        cmd.type === 'inject_hazard' ||
        cmd.type === 'clear_hazard')
    ) {
      set({ lastError: `Command "${cmd.type}" is disabled in Live mode.` });
      return;
    }

    if (usingMock || !sessionId) {
      if (!snapshot) return;
      applyOfflineCommand(cmd, snapshot, get(), set);
      return;
    }

    const transport = activeTransport;
    const isCurrent = () => transport === activeTransport && get().sessionId === sessionId;
    try {
      const res = await fetch(sessionUrl(sessionId, 'commands'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cmd),
        signal: transport?.controller.signal,
      });
      if (!isCurrent()) return;
      if (res.status === 404) {
        await get().recreateSession();
        return;
      }
      if (!res.ok) {
        const lastError = await readApiError(res, 'Command failed');
        if (isCurrent()) set({ lastError });
        return;
      }
      const body = (await res.json().catch(() => null)) as
        { snapshot?: WorldSnapshot } | WorldSnapshot | null;
      const nextSnapshot =
        body && typeof body === 'object' && 'snapshot' in body ? body.snapshot : body;
      if (
        isCurrent() &&
        nextSnapshot &&
        typeof nextSnapshot === 'object' &&
        'sessionId' in nextSnapshot
      ) {
        get().applySnapshot(nextSnapshot);
      }
    } catch (err) {
      if (isCurrent()) {
        set({ lastError: err instanceof Error ? err.message : 'Network error sending command' });
      }
    }
  },

  generateBrief: async () => {
    const { usingMock, sessionId, snapshot } = get();
    if (!snapshot || get().briefLoading) return;
    set({ briefLoading: true, lastError: null });

    if (usingMock || !sessionId) {
      const mockBrief = {
        headline: `Hyderabad ${snapshot.mode.toUpperCase()} Brief (${snapshot.stormPhase ?? 'active'})`,
        bullets: [
          `Active hazards: ${String(snapshot.hazards.length)} · Pending overrides: ${String(snapshot.overrides.filter((o) => o.status === 'pending').length)}`,
          `Active orders: ${String(snapshot.orders.length)} · Fleet enroute: ${String(snapshot.vehicles.filter((v) => v.state === 'enroute').length)}`,
        ],
        risks: snapshot.hazards.map((h) => `Zone ${h.zoneId} at Danger Level ${String(h.level)}`),
        nextActions: ['Monitor Musi corridor danger thresholds and clear pending overrides.'],
        source: 'template' as const,
        generatedAtSim: snapshot.simTime,
      };
      set({ snapshot: { ...snapshot, brief: mockBrief }, briefLoading: false });
      return;
    }

    const transport = activeTransport;
    const isCurrent = () => transport === activeTransport && get().sessionId === sessionId;
    try {
      const res = await fetch(sessionUrl(sessionId, 'brief'), {
        signal: transport?.controller.signal,
      });
      if (!isCurrent()) return;
      if (res.status === 404) {
        await get().recreateSession();
        return;
      }
      if (!res.ok) {
        const lastError = await readApiError(res, 'Brief generation failed');
        if (isCurrent()) set({ lastError });
        return;
      }
      const rawBrief: unknown = await res.json();
      const curr = get().snapshot;
      if (isCurrent() && curr) {
        const normalizedBrief = normalizeSituationBrief(rawBrief, curr.simTime);
        if (normalizedBrief) {
          set({ snapshot: { ...curr, brief: normalizedBrief } });
        }
      }
    } catch (err) {
      if (isCurrent()) {
        set({ lastError: err instanceof Error ? err.message : 'Network error generating brief' });
      }
    } finally {
      if (isCurrent()) set({ briefLoading: false });
    }
  },

  cleanup: () => {
    stopActiveTransport();
  },
}));
