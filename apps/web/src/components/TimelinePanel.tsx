import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { formatSimTime } from '../lib/formatters.js';
import { useSwarmStore } from '../store/useSwarmStore.js';
import type { AgentEvent, AgentId } from '../types/contracts.js';
import { IconAlert, IconCheck, IconShield } from './Icons.js';

type TimelineView = 'timeline' | 'handoffs';
type AgentFilter = 'all' | AgentId;

const AGENT_FILTERS: ReadonlyArray<{ id: AgentFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'sentinel', label: 'Sentinel' },
  { id: 'broker', label: 'Broker' },
  { id: 'navigator', label: 'Navigator' },
  { id: 'commander', label: 'Commander' },
];

function getAgentBadgeClass(agent: AgentId): string {
  switch (agent) {
    case 'sentinel':
      return 'badge badge-warn';
    case 'broker':
      return 'badge badge-info';
    case 'navigator':
      return 'badge badge-ok';
    case 'commander':
      return 'badge badge-watch';
    case 'system':
    case 'human':
    default:
      return 'badge';
  }
}

function parseHandoff(evt: AgentEvent): { from: string; to: string; reason: string } {
  const rawFrom = evt.payload['from'];
  const rawTo = evt.payload['to'];
  const rawReason = evt.payload['reason'];
  return {
    from: typeof rawFrom === 'string' && rawFrom.length > 0 ? rawFrom : evt.agent,
    to: typeof rawTo === 'string' && rawTo.length > 0 ? rawTo : 'unknown',
    reason: typeof rawReason === 'string' && rawReason.length > 0 ? rawReason : evt.summary,
  };
}

export function TimelinePanel() {
  const mode = useSwarmStore((s) => s.mode);
  const events = useSwarmStore((s) => s.events);
  const snapshot = useSwarmStore((s) => s.snapshot);
  const inspectDecision = useSwarmStore((s) => s.inspectDecision);
  const sendCommand = useSwarmStore((s) => s.sendCommand);

  const [activeView, setActiveView] = useState<TimelineView>('timeline');
  const [agentFilter, setAgentFilter] = useState<AgentFilter>('all');
  const [rainMmH, setRainMmH] = useState<number>(35);
  const [selectedZoneId, setSelectedZoneId] = useState<string>('');
  const rainTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const baseId = useId();

  useEffect(() => {
    return () => {
      if (rainTimerRef.current !== null) clearTimeout(rainTimerRef.current);
    };
  }, []);

  const handleViewTabKeyDown = (e: KeyboardEvent<HTMLButtonElement>, current: TimelineView) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft' || e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      const next: TimelineView =
        e.key === 'Home'
          ? 'timeline'
          : e.key === 'End'
            ? 'handoffs'
            : current === 'timeline'
              ? 'handoffs'
              : 'timeline';
      setActiveView(next);
      document.getElementById(`${baseId}-tab-${next}`)?.focus();
    }
  };

  const zones = snapshot?.zones ?? [];
  const effectiveZoneId = zones.some((z) => z.id === selectedZoneId)
    ? selectedZoneId
    : (zones[0]?.id ?? '');

  const filteredEvents = (
    agentFilter === 'all' ? events : events.filter((e) => e.agent === agentFilter)
  )
    .slice()
    .reverse();

  const handoffEvents = events
    .filter((e) => e.type === 'agent.handoff')
    .slice()
    .reverse();

  return (
    <section className="panel" aria-label="Event Timeline and Scenario Controls">
      <div className="panel-header" style={{ flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
          <h2 className="panel-title">Operations Log</h2>
          <div
            role="tablist"
            aria-label="Timeline views"
            style={{ display: 'flex', gap: '0.35rem' }}
          >
            <button
              id={`${baseId}-tab-timeline`}
              type="button"
              role="tab"
              aria-selected={activeView === 'timeline'}
              aria-controls={`${baseId}-panel-timeline`}
              tabIndex={activeView === 'timeline' ? 0 : -1}
              className={`btn btn-sm ${activeView === 'timeline' ? 'btn-primary' : ''}`}
              onClick={() => {
                setActiveView('timeline');
              }}
              onKeyDown={(e) => {
                handleViewTabKeyDown(e, 'timeline');
              }}
            >
              Event Timeline ({String(events.length)})
            </button>
            <button
              id={`${baseId}-tab-handoffs`}
              type="button"
              role="tab"
              aria-selected={activeView === 'handoffs'}
              aria-controls={`${baseId}-panel-handoffs`}
              tabIndex={activeView === 'handoffs' ? 0 : -1}
              className={`btn btn-sm ${activeView === 'handoffs' ? 'btn-primary' : ''}`}
              onClick={() => {
                setActiveView('handoffs');
              }}
              onKeyDown={(e) => {
                handleViewTabKeyDown(e, 'handoffs');
              }}
            >
              Handoff Ledger ({String(handoffEvents.length)})
            </button>
          </div>
        </div>

        {mode === 'demo' ? (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '0.6rem',
              flexWrap: 'wrap',
            }}
            aria-label="Demo scenario controls"
          >
            <label
              htmlFor="rain-override-slider"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.4rem',
                fontSize: '0.78rem',
                color: 'var(--text-secondary)',
              }}
            >
              <span>Rain Override:</span>
              <input
                id="rain-override-slider"
                type="range"
                min={0}
                max={80}
                step={1}
                value={rainMmH}
                aria-valuetext={`${String(rainMmH)} mm per hour`}
                onChange={(e) => {
                  const nextRain = Number(e.target.value);
                  setRainMmH(nextRain);
                  if (rainTimerRef.current !== null) clearTimeout(rainTimerRef.current);
                  rainTimerRef.current = setTimeout(() => {
                    rainTimerRef.current = null;
                    void sendCommand({ type: 'set_rain', rainMmH: nextRain });
                  }, 180);
                }}
              />
              <span className="badge badge-info">{String(rainMmH)} mm/h</span>
            </label>

            <label
              htmlFor="hazard-zone-select"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.35rem',
                fontSize: '0.78rem',
                color: 'var(--text-secondary)',
              }}
            >
              <span>Zone:</span>
              <select
                id="hazard-zone-select"
                value={effectiveZoneId}
                onChange={(e) => {
                  setSelectedZoneId(e.target.value);
                }}
                style={{
                  maxWidth: '170px',
                  background: 'var(--bg-inset)',
                  color: 'var(--text-primary)',
                  border: '1px solid var(--border-strong)',
                  borderRadius: 'var(--radius-sm)',
                  padding: '0.2rem 0.4rem',
                  fontSize: '0.78rem',
                }}
              >
                {zones.length === 0 ? (
                  <option value="">No zones</option>
                ) : (
                  zones.map((z) => (
                    <option key={z.id} value={z.id}>
                      {z.name}
                    </option>
                  ))
                )}
              </select>
            </label>

            <button
              type="button"
              className="btn btn-sm btn-danger"
              disabled={effectiveZoneId.length === 0}
              onClick={() => {
                if (effectiveZoneId.length > 0) {
                  void sendCommand({ type: 'inject_hazard', zoneId: effectiveZoneId });
                }
              }}
            >
              <IconAlert size={14} />
              Inject Hazard
            </button>

            <button
              type="button"
              className="btn btn-sm btn-ok"
              disabled={effectiveZoneId.length === 0}
              onClick={() => {
                if (effectiveZoneId.length > 0) {
                  void sendCommand({ type: 'clear_hazard', zoneId: effectiveZoneId });
                }
              }}
            >
              <IconCheck size={14} />
              Clear Hazard
            </button>
          </div>
        ) : (
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => {
                void sendCommand({
                  type: 'create_request',
                  campId: 'camp-malakpet',
                  items: { water_l: 2000, food_kits: 50 },
                  priority: 'high',
                  note: 'Readiness drill against live Open-Meteo conditions',
                });
              }}
            >
              <IconShield size={14} />
              Run Readiness Drill
            </button>
          </div>
        )}
      </div>

      <div className="panel-body" style={{ maxBlockSize: '230px' }}>
        {activeView === 'timeline' ? (
          <div
            id={`${baseId}-panel-timeline`}
            role="tabpanel"
            aria-labelledby={`${baseId}-tab-timeline`}
          >
            <div
              role="group"
              aria-label="Filter events by agent"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '0.35rem',
                marginBlockEnd: '0.55rem',
                flexWrap: 'wrap',
              }}
            >
              <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>Agent:</span>
              {AGENT_FILTERS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  aria-pressed={agentFilter === f.id}
                  className={`btn btn-sm ${agentFilter === f.id ? 'btn-primary' : ''}`}
                  onClick={() => {
                    setAgentFilter(f.id);
                  }}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className="sr-only" aria-live="polite" aria-atomic="true">
              {filteredEvents[0]
                ? `${filteredEvents[0].agent}: ${filteredEvents[0].summary}`
                : 'No events recorded for this filter.'}
            </div>
            <ol
              aria-label="Agent event timeline"
              style={{
                listStyle: 'none',
                margin: 0,
                padding: 0,
                display: 'flex',
                flexDirection: 'column',
                gap: '0.35rem',
              }}
            >
              {filteredEvents.length === 0 ? (
                <li style={{ color: 'var(--text-muted)', fontSize: '0.8rem' }}>
                  No events recorded for this filter.
                </li>
              ) : (
                filteredEvents.map((evt) => {
                  const decisionId = evt.decisionId;
                  const hasDecision = typeof decisionId === 'string' && decisionId.length > 0;
                  const rowContent = (
                    <>
                      <span
                        style={{
                          fontFamily: 'var(--font-mono)',
                          fontSize: '0.74rem',
                          color: 'var(--text-muted)',
                          minInlineSize: '3.75rem',
                          flexShrink: 0,
                        }}
                      >
                        {formatSimTime(evt.simTime)}
                      </span>
                      <span className={getAgentBadgeClass(evt.agent)}>{evt.agent}</span>
                      <span
                        style={{
                          fontFamily: 'var(--font-mono)',
                          fontSize: '0.74rem',
                          color: 'var(--text-secondary)',
                          overflowWrap: 'anywhere',
                        }}
                      >
                        {evt.type}
                      </span>
                      <span
                        style={{
                          flex: '1 1 180px',
                          minWidth: 0,
                          textAlign: 'start',
                          color: 'var(--text-primary)',
                          overflowWrap: 'anywhere',
                        }}
                      >
                        {evt.summary}
                      </span>
                      {hasDecision ? <span className="badge badge-info">Inspect</span> : null}
                    </>
                  );

                  return (
                    <li key={evt.id} style={{ minWidth: 0, maxWidth: '100%' }}>
                      {hasDecision ? (
                        <button
                          type="button"
                          onClick={() => {
                            inspectDecision(decisionId);
                          }}
                          className="log-row log-row-btn"
                        >
                          {rowContent}
                        </button>
                      ) : (
                        <div className="log-row">{rowContent}</div>
                      )}
                    </li>
                  );
                })
              )}
            </ol>
          </div>
        ) : (
          <div
            id={`${baseId}-panel-handoffs`}
            role="tabpanel"
            aria-labelledby={`${baseId}-tab-handoffs`}
          >
            <ol
              aria-label="Agent handoff ledger"
              style={{
                listStyle: 'none',
                margin: 0,
                padding: 0,
                display: 'flex',
                flexDirection: 'column',
                gap: '0.4rem',
              }}
            >
              {handoffEvents.length === 0 ? (
                <li style={{ color: 'var(--text-muted)', fontSize: '0.8rem' }}>
                  No agent handoffs recorded yet.
                </li>
              ) : (
                handoffEvents.map((evt) => {
                  const handoff = parseHandoff(evt);
                  return (
                    <li
                      key={evt.id}
                      className="log-row"
                      style={{ gap: '0.6rem', padding: '0.4rem 0.6rem' }}
                    >
                      <span
                        style={{
                          fontFamily: 'var(--font-mono)',
                          fontSize: '0.74rem',
                          color: 'var(--text-muted)',
                        }}
                      >
                        {formatSimTime(evt.simTime)}
                      </span>
                      <span className="badge badge-info">
                        {handoff.from} &rarr; {handoff.to}
                      </span>
                      <span style={{ color: 'var(--text-primary)', flex: 1 }}>
                        {handoff.reason}
                      </span>
                    </li>
                  );
                })
              )}
            </ol>
          </div>
        )}
      </div>
    </section>
  );
}
