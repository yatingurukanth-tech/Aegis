import type { ReactElement } from 'react';
import { useSwarmStore } from '../store/useSwarmStore.js';
import type {
  AgentEvent,
  AgentId,
  Answer,
  DecisionProvider,
  DecisionRecord,
} from '../types/contracts.js';
import { IconAlert, IconCheck, IconPause, IconShield } from './Icons.js';

interface AgentMeta {
  id: AgentId;
  name: string;
  role: string;
}

const AGENTS: readonly AgentMeta[] = [
  {
    id: 'sentinel',
    name: 'Weather & Hazard Sentinel',
    role: 'Monitors rainfall, river discharge & flood zones',
  },
  {
    id: 'broker',
    name: 'Supply & Inventory Broker',
    role: 'Allocates depot stock & purchase orders',
  },
  {
    id: 'navigator',
    name: 'Safe-Route Navigator',
    role: 'Computes hazard-free delivery routes',
  },
  {
    id: 'commander',
    name: 'Dispatch Commander',
    role: 'Coordinates dispatch releases & overrides',
  },
];

interface StatusInfo {
  label: 'Active' | 'Escalated' | 'Standby' | 'Alert';
  badgeClass: string;
  icon: ReactElement;
}

interface ProbabilitySummary {
  label: string;
  pct: number;
}

function formatSimTime(simTime: number): string {
  const totalSec = Math.max(0, Math.floor(simTime));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `T+${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function getLatestAgentEvent(
  events: readonly AgentEvent[],
  agentId: AgentId,
): AgentEvent | undefined {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const evt = events[i];
    if (evt !== undefined && evt.agent === agentId) {
      return evt;
    }
  }
  return undefined;
}

function deriveAgentStatus(
  latestEvent: AgentEvent | undefined,
  decision: DecisionRecord | undefined,
): StatusInfo {
  if (latestEvent === undefined) {
    return {
      label: 'Standby',
      badgeClass: 'badge',
      icon: <IconPause size={12} />,
    };
  }

  if (
    latestEvent.type === 'agent.error' ||
    latestEvent.type === 'override.requested' ||
    latestEvent.type === 'route.blocked' ||
    latestEvent.type === 'hazard.activated'
  ) {
    return {
      label: 'Alert',
      badgeClass: 'badge badge-crit',
      icon: <IconAlert size={12} />,
    };
  }

  if (
    decision !== undefined &&
    (decision.lowConfidence.length > 0 ||
      (decision.escalatedFrom !== undefined && decision.escalatedFrom.length > 0))
  ) {
    return {
      label: 'Escalated',
      badgeClass: 'badge badge-warn',
      icon: <IconAlert size={12} />,
    };
  }

  return {
    label: 'Active',
    badgeClass: 'badge badge-ok',
    icon: <IconCheck size={12} />,
  };
}

function providerBadgeClass(provider: DecisionProvider): string {
  switch (provider) {
    case 'clef-flash':
      return 'badge badge-ok';
    case 'clef':
    case 'gemini-decision-1':
      return 'badge badge-info';
    case 'rules':
      return 'badge badge-watch';
    case 'recorded':
    case 'cached':
      return 'badge';
  }
}

function clampPct(value: number): number {
  return Math.round(Math.max(0, Math.min(1, value)) * 100);
}

function extractAnswerSummary(questionKey: string, answer: Answer): ProbabilitySummary {
  const cleanKey = questionKey.replace(/__/g, ' · ');

  switch (answer.type) {
    case 'noul': {
      const verdict = answer.p >= 0.5 ? 'yes' : 'no';
      return {
        label: `${cleanKey}: ${verdict}`,
        pct: clampPct(answer.p),
      };
    }
    case 'choice': {
      const topProb = answer.probs[answer.top] ?? answer.confidence;
      return {
        label: `${cleanKey}: ${answer.top}`,
        pct: clampPct(topProb),
      };
    }
    case 'score': {
      let bestIdx = 0;
      let bestProb = 0;
      for (let i = 0; i < answer.probs.length; i += 1) {
        const prob = answer.probs[i];
        if (prob !== undefined && prob > bestProb) {
          bestProb = prob;
          bestIdx = i;
        }
      }
      const probValue = answer.probs.length > 0 ? bestProb : answer.confidence;
      return {
        label: `${cleanKey}: L${String(bestIdx)} (${answer.level.toFixed(1)})`,
        pct: clampPct(probValue),
      };
    }
  }
}

function getLatestProbabilitySummary(decision: DecisionRecord | undefined): ProbabilitySummary | null {
  if (decision === undefined) return null;
  const entries = Object.entries(decision.answers);
  const lastEntry = entries[entries.length - 1];
  if (lastEntry === undefined) return null;
  const [questionKey, answer] = lastEntry;
  return extractAnswerSummary(questionKey, answer);
}

export function SwarmPanel(): ReactElement {
  const events = useSwarmStore((s) => s.events);
  const snapshot = useSwarmStore((s) => s.snapshot);
  const inspectDecision = useSwarmStore((s) => s.inspectDecision);

  return (
    <section aria-label="Agent Swarm" className="panel">
      <header className="panel-header">
        <h2
          className="panel-title"
          style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}
        >
          <IconShield size={16} />
          <span>Agent Swarm</span>
        </h2>
        <span className="badge">{events.length} events</span>
      </header>

      <div
        className="panel-body"
        style={{ display: 'flex', flexDirection: 'column', gap: 'var(--gap-sm)' }}
      >
        {AGENTS.map((agent) => {
          const latestEvent = getLatestAgentEvent(events, agent.id);
          const decisionId = latestEvent?.decisionId;
          const decision =
            decisionId !== undefined && snapshot !== null
              ? snapshot.decisions[decisionId]
              : undefined;
          const status = deriveAgentStatus(latestEvent, decision);
          const probSummary = getLatestProbabilitySummary(decision);
          const canInspect = decisionId !== undefined;

          return (
            <button
              key={agent.id}
              type="button"
              disabled={!canInspect}
              onClick={() => {
                if (decisionId !== undefined) {
                  inspectDecision(decisionId);
                }
              }}
              aria-label={
                canInspect
                  ? `${agent.name} — ${status.label}. Inspect decision ${decisionId}`
                  : `${agent.name} — ${status.label}. No decision available`
              }
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '0.45rem',
                width: '100%',
                textAlign: 'left',
                padding: '0.65rem 0.75rem',
                background: 'var(--bg-elevated)',
                border: '1px solid var(--border-subtle)',
                borderRadius: 'var(--radius-md)',
                color: 'var(--text-primary)',
                fontFamily: 'inherit',
                cursor: canInspect ? 'pointer' : 'default',
                opacity: 1,
                transition: 'border-color 120ms ease, background-color 120ms ease',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  justifyContent: 'space-between',
                  gap: 'var(--gap-xs)',
                  width: '100%',
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: '0.86rem', lineHeight: 1.25 }}>
                    {agent.name}
                  </div>
                  <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>
                    {agent.role}
                  </div>
                </div>
                <span className={status.badgeClass}>
                  {status.icon}
                  <span>{status.label}</span>
                </span>
              </div>

              <div
                style={{
                  fontSize: '0.79rem',
                  color: latestEvent !== undefined ? 'var(--text-secondary)' : 'var(--text-muted)',
                  lineHeight: 1.35,
                }}
              >
                {latestEvent !== undefined
                  ? latestEvent.summary
                  : 'Awaiting telemetry or dispatch trigger.'}
              </div>

              {latestEvent !== undefined && (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: '0.35rem',
                    width: '100%',
                  }}
                >
                  <span
                    style={{
                      fontFamily: 'var(--font-mono)',
                      fontSize: '0.72rem',
                      color: 'var(--text-muted)',
                    }}
                  >
                    {formatSimTime(latestEvent.simTime)}
                  </span>

                  {decision !== undefined && (
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: '0.3rem',
                      }}
                    >
                      <span className={providerBadgeClass(decision.provider)}>
                        {decision.provider}
                      </span>
                      <span
                        style={{
                          fontFamily: 'var(--font-mono)',
                          fontSize: '0.72rem',
                          color: 'var(--text-muted)',
                        }}
                      >
                        {decision.latencyMs}ms
                      </span>
                      {(decision.cached || decision.provider === 'cached') && (
                        <span className="badge">cached</span>
                      )}
                    </div>
                  )}
                </div>
              )}

              {probSummary !== null && (
                <div style={{ width: '100%' }}>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      gap: '0.5rem',
                      fontSize: '0.74rem',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    <span
                      style={{
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {probSummary.label}
                    </span>
                    <span
                      style={{
                        fontFamily: 'var(--font-mono)',
                        fontWeight: 700,
                        color: 'var(--text-primary)',
                        flexShrink: 0,
                      }}
                    >
                      {probSummary.pct}%
                    </span>
                  </div>
                  <div
                    role="progressbar"
                    aria-label={`${probSummary.label} probability`}
                    aria-valuenow={probSummary.pct}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    style={{
                      height: '6px',
                      borderRadius: '999px',
                      background: 'var(--bg-inset)',
                      border: '1px solid var(--border-subtle)',
                      overflow: 'hidden',
                      marginTop: '3px',
                    }}
                  >
                    <div
                      style={{
                        width: `${String(probSummary.pct)}%`,
                        height: '100%',
                        background:
                          probSummary.pct >= 70 ? 'var(--accent-primary)' : 'var(--status-watch)',
                        borderRadius: '999px',
                        transition: 'width 160ms ease',
                      }}
                    />
                  </div>
                </div>
              )}
            </button>
          );
        })}
      </div>
    </section>
  );
}
