import { create } from 'zustand';
import {
  createMockBudget,
  createMockEvents,
  createMockSnapshot,
  createMockTick,
} from '../lib/mockSse.js';
import { normalizeSituationBrief, normalizeWorldSnapshot } from '../lib/normalizeSnapshot.js';
import { SseClient } from '../lib/sse.js';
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

let activeSse: SseClient | null = null;
let mockTimer: ReturnType<typeof setInterval> | null = null;
let snapshotRefreshInFlight = false;

const SNAPSHOT_SYNC_EVENTS = new Set([
  'hazard.activated',
  'hazard.cleared',
  'order.requested',
  'order.planned',
  'route.blocked',
  'route.replanned',
  'vehicle.assigned',
  'vehicle.held',
  'dispatch.released',
  'dispatch.delivered',
  'override.requested',
  'override.resolved',
  'brief.generated',
]);

function stopActiveTransport(): void {
  if (activeSse) {
    activeSse.close();
    activeSse = null;
  }
  if (mockTimer !== null) {
    clearInterval(mockTimer);
    mockTimer = null;
  }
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
            tick.paused !== undefined
              ? !tick.paused
              : (tick.running ?? state.snapshot.running),
          speed: tick.speed ?? state.snapshot.speed,
          ...(tick.stormPhase !== undefined
            ? { stormPhase: tick.stormPhase }
            : {}),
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

  applyBudget: (budget) => {
    set((state) => ({
      budget,
      snapshot: state.snapshot ? { ...state.snapshot, budget } : null,
    }));
  },

  initSession: async (mode, scenarioIdArg) => {
    stopActiveTransport();
    const scenarioId = scenarioIdArg ?? get().scenarioId;
    set({
      mode,
      scenarioId,
      connectionState: 'connecting',
      lastError: null,
    });

    try {
      const cfgRes = await fetch('/api/config');
      if (cfgRes.ok) {
        const cfg = (await cfgRes.json()) as AppConfig;
        set({ config: cfg });
      }
    } catch {
      // Keep default config in mock/offline mode
    }

    try {
      const res = await fetch('/api/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode, scenarioId }),
      });

      if (!res.ok) {
        throw new Error(`Session creation failed (${String(res.status)})`);
      }

      const data = (await res.json()) as { sessionId: string; snapshot?: WorldSnapshot };
      const sessionId = data.sessionId;
      if (data.snapshot) {
        get().applySnapshot(data.snapshot);
      }
      set({ sessionId, usingMock: false });

      try {
        const budgetRes = await fetch('/api/budget');
        if (budgetRes.ok) {
          const b = (await budgetRes.json()) as BudgetSnapshot;
          get().applyBudget(b);
        }
      } catch {
        // Budget will arrive via SSE budget event
      }

      const sse = new SseClient({
        url: `/api/sessions/${encodeURIComponent(sessionId)}/stream`,
        onStateChange: (connectionState) => {
          set({ connectionState });
        },
        onSessionNotFound: () => {
          void get().recreateSession();
        },
        onMessage: (msg) => {
          try {
            if (msg.event === 'snapshot') {
              const snap = JSON.parse(msg.data) as WorldSnapshot;
              get().applySnapshot(snap);
            } else if (msg.event === 'tick') {
              const tick = JSON.parse(msg.data) as SseTickPayload;
              get().applyTick(tick);
            } else if (msg.event === 'agent_event') {
              const evt = JSON.parse(msg.data) as AgentEvent;
              get().applyAgentEvent(evt);
              if (
                SNAPSHOT_SYNC_EVENTS.has(evt.type) &&
                !get().usingMock &&
                !snapshotRefreshInFlight
              ) {
                const sid = get().sessionId;
                if (sid) {
                  snapshotRefreshInFlight = true;
                  void fetch(`/api/sessions/${encodeURIComponent(sid)}/snapshot`)
                    .then(async (snapRes) => {
                      if (snapRes.ok && get().sessionId === sid) {
                        const fresh = (await snapRes.json()) as WorldSnapshot;
                        get().applySnapshot(fresh);
                      }
                    })
                    .catch(() => {
                      // Non-fatal; next tick/snapshot will sync
                    })
                    .finally(() => {
                      snapshotRefreshInFlight = false;
                    });
                }
              }
            } else if (msg.event === 'budget') {
              const b = JSON.parse(msg.data) as BudgetSnapshot;
              get().applyBudget(b);
            }
          } catch {
            // Ignore malformed SSE JSON payload
          }
        },
      });
      activeSse = sse;
      sse.start();
    } catch {
      // Fallback to mock SSE stream so UI is fully operable before SERVER P27
      const mockSnap = createMockSnapshot(mode, scenarioId);
      const mockEvts = createMockEvents(mode);
      set({
        usingMock: true,
        connectionState: 'connected',
        snapshot: mockSnap,
        events: mockEvts,
        budget: createMockBudget(mockSnap),
        sessionId: mockSnap.sessionId,
      });

      mockTimer = setInterval(() => {
        const curr = get().snapshot;
        if (!curr || !curr.running) return;
        get().applyTick(createMockTick(curr, 1));
      }, 500);
    }
  },

  recreateSession: async () => {
    const { mode, scenarioId } = get();
    await get().initSession(mode, scenarioId);
  },

  sendCommand: async (cmd) => {
    const { usingMock, sessionId, snapshot, mode } = get();
    if (mode === 'live' && (cmd.type === 'pause' || cmd.type === 'resume' || cmd.type === 'speed' || cmd.type === 'reset' || cmd.type === 'set_rain' || cmd.type === 'inject_hazard' || cmd.type === 'clear_hazard')) {
      set({ lastError: `Command "${cmd.type}" is disabled in Live mode.` });
      return;
    }

    if (usingMock || !sessionId) {
      if (!snapshot) return;
      if (cmd.type === 'pause') {
        set({ snapshot: { ...snapshot, running: false } });
      } else if (cmd.type === 'resume') {
        set({ snapshot: { ...snapshot, running: true } });
      } else if (cmd.type === 'speed') {
        set({ snapshot: { ...snapshot, speed: cmd.speed } });
      } else if (cmd.type === 'reset') {
        const fresh = createMockSnapshot(mode, cmd.scenarioId ?? snapshot.scenarioId);
        set({ snapshot: fresh, events: createMockEvents(mode), budget: fresh.budget });
      } else if (cmd.type === 'set_rain') {
        const nextStates = { ...snapshot.zoneStates };
        for (const [k, zs] of Object.entries(nextStates)) {
          nextStates[k] = { ...zs, rainMmH: cmd.rainMmH };
        }
        set({ snapshot: { ...snapshot, zoneStates: nextStates } });
      } else if (cmd.type === 'inject_hazard') {
        const target = snapshot.zones.find((z) => z.id === cmd.zoneId);
        if (target) {
          const level = cmd.level ?? 3;
          const nextHazards = [
            ...snapshot.hazards.filter((h) => h.zoneId !== cmd.zoneId),
            {
              id: `haz-${cmd.zoneId}-${String(Date.now())}`,
              zoneId: cmd.zoneId,
              polygon: target.polygon,
              level,
              activatedSim: snapshot.simTime,
            },
          ];
          const existingState = snapshot.zoneStates[cmd.zoneId];
          const nextStates = existingState
            ? {
                ...snapshot.zoneStates,
                [cmd.zoneId]: { ...existingState, danger: level, closure: true },
              }
            : snapshot.zoneStates;
          set({ snapshot: { ...snapshot, hazards: nextHazards, zoneStates: nextStates } });
          get().applyAgentEvent({
            id: `evt-inj-${String(Date.now())}`,
            seq: get().events.length + 1,
            simTime: snapshot.simTime,
            agent: 'sentinel',
            type: 'hazard.activated',
            summary: `Manual hazard injected at ${target.name} (Level ${String(level)}).`,
            payload: { zoneId: cmd.zoneId, level },
          });
        }
      } else if (cmd.type === 'clear_hazard') {
        const nextHazards = snapshot.hazards.filter((h) => h.zoneId !== cmd.zoneId);
        const existingState = snapshot.zoneStates[cmd.zoneId];
        const nextStates = existingState
          ? {
              ...snapshot.zoneStates,
              [cmd.zoneId]: { ...existingState, danger: 0 as const, closure: false },
            }
          : snapshot.zoneStates;
        set({ snapshot: { ...snapshot, hazards: nextHazards, zoneStates: nextStates } });
      } else if (cmd.type === 'create_request') {
        const newReq = {
          id: `req-${String(Date.now())}`,
          campId: cmd.campId,
          items: cmd.items,
          priority: cmd.priority,
          ...(cmd.note ? { note: cmd.note } : {}),
          createdSim: snapshot.simTime,
          status: 'planned' as const,
        };
        set({ snapshot: { ...snapshot, requests: [newReq, ...snapshot.requests] } });
        get().applyAgentEvent({
          id: `evt-req-${String(Date.now())}`,
          seq: get().events.length + 1,
          simTime: snapshot.simTime,
          agent: 'broker',
          type: 'order.requested',
          summary: `Relief request ${newReq.id} queued for ${cmd.campId} (${cmd.priority}).`,
          payload: { requestId: newReq.id, campId: cmd.campId },
        });
      } else {
        // resolve_override
        const nextOverrides = snapshot.overrides.map((o) =>
          o.id === cmd.overrideId
            ? { ...o, status: cmd.resolution, resolvedBy: get().role }
            : o,
        );
        const nextVehicles = snapshot.vehicles.map((v) =>
          v.state === 'holding' && cmd.resolution === 'approved'
            ? { ...v, state: 'enroute' as const }
            : v,
        );
        set({ snapshot: { ...snapshot, overrides: nextOverrides, vehicles: nextVehicles } });
        get().applyAgentEvent({
          id: `evt-ovr-${String(Date.now())}`,
          seq: get().events.length + 1,
          simTime: snapshot.simTime,
          agent: 'commander',
          type: 'override.resolved',
          summary: `Override ${cmd.overrideId} ${cmd.resolution} by ${get().role}.`,
          payload: { overrideId: cmd.overrideId, resolution: cmd.resolution },
        });
      }
      return;
    }

    try {
      const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/commands`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cmd),
      });
      if (res.status === 404) {
        await get().recreateSession();
        return;
      }
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as {
          error?: { message?: string };
        };
        set({ lastError: errBody.error?.message ?? `Command failed (${String(res.status)})` });
        return;
      }
      const cmdBody = (await res.json().catch(() => null)) as
        | { snapshot?: WorldSnapshot }
        | WorldSnapshot
        | null;
      if (cmdBody && typeof cmdBody === 'object') {
        const maybeSnap = 'snapshot' in cmdBody ? cmdBody.snapshot : cmdBody;
        if (maybeSnap && typeof maybeSnap === 'object' && 'sessionId' in maybeSnap) {
          get().applySnapshot(maybeSnap);
        }
      }
    } catch (err) {
      set({ lastError: err instanceof Error ? err.message : 'Network error sending command' });
    }
  },

  generateBrief: async () => {
    const { usingMock, sessionId, snapshot } = get();
    if (!snapshot) return;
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

    try {
      const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/brief`);
      if (res.status === 404) {
        await get().recreateSession();
        return;
      }
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
        set({ lastError: errBody.error?.message ?? `Brief generation failed (${String(res.status)})` });
        return;
      }
      const rawBrief: unknown = await res.json();
      const curr = get().snapshot;
      if (curr) {
        const normalizedBrief = normalizeSituationBrief(rawBrief, curr.simTime);
        if (normalizedBrief) {
          set({ snapshot: { ...curr, brief: normalizedBrief } });
        }
      }
    } catch (err) {
      set({ lastError: err instanceof Error ? err.message : 'Network error generating brief' });
    } finally {
      set({ briefLoading: false });
    }
  },

  cleanup: () => {
    stopActiveTransport();
  },
}));
