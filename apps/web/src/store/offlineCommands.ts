import { createMockEvents, createMockSnapshot } from '../lib/mockSse.js';
import type { SessionCommand, WorldSnapshot } from '../types/contracts.js';
import type { SwarmState } from './useSwarmStore.js';

export function applyOfflineCommand(
  cmd: SessionCommand,
  snapshot: WorldSnapshot,
  state: Pick<SwarmState, 'role' | 'mode' | 'events' | 'applyAgentEvent'>,
  set: (patch: Partial<SwarmState>) => void,
): void {
  const { mode } = state;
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
      const danger =
        cmd.rainMmH >= 40
          ? 4
          : cmd.rainMmH >= 28
            ? 3
            : cmd.rainMmH >= 15
              ? 2
              : cmd.rainMmH >= 5
                ? 1
                : 0;
      nextStates[k] = { ...zs, rainMmH: cmd.rainMmH, danger, closure: danger >= 2 };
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
      state.applyAgentEvent({
        id: `evt-inj-${String(Date.now())}`,
        seq: state.events.length + 1,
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
    state.applyAgentEvent({
      id: `evt-req-${String(Date.now())}`,
      seq: state.events.length + 1,
      simTime: snapshot.simTime,
      agent: 'broker',
      type: 'order.requested',
      summary: `Relief request ${newReq.id} queued for ${cmd.campId} (${cmd.priority}).`,
      payload: { requestId: newReq.id, campId: cmd.campId },
    });
  } else {
    // resolve_override
    const targetOverride = snapshot.overrides.find((o) => o.id === cmd.overrideId);
    const nextOverrides = snapshot.overrides.map((o) =>
      o.id === cmd.overrideId ? { ...o, status: cmd.resolution, resolvedBy: state.role } : o,
    );
    const nextVehicles = snapshot.vehicles.map((v) =>
      v.state === 'holding' &&
      cmd.resolution === 'approved' &&
      (targetOverride === undefined ||
        v.orderId === undefined ||
        snapshot.orders.some(
          (o) => o.id === v.orderId && o.decisionId === targetOverride.decisionId,
        ))
        ? { ...v, state: 'enroute' as const }
        : v,
    );
    set({
      snapshot: {
        ...snapshot,
        overrides: nextOverrides,
        vehicles: nextVehicles,
      },
    });
    state.applyAgentEvent({
      id: `evt-ovr-${String(Date.now())}`,
      seq: state.events.length + 1,
      simTime: snapshot.simTime,
      agent: 'commander',
      type: 'override.resolved',
      summary: `Override ${cmd.overrideId} ${cmd.resolution} by ${state.role}.`,
      payload: { overrideId: cmd.overrideId, resolution: cmd.resolution },
    });
  }
}
