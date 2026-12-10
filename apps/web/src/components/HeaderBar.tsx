import type { ChangeEvent } from 'react';
import { useSwarmStore } from '../store/useSwarmStore.js';
import type { AppMode, DecisionProvider } from '../types/contracts.js';
import {
  IconAlert,
  IconCheck,
  IconPause,
  IconPlay,
  IconShield,
} from './Icons.js';

export interface HeaderBarProps {
  mode: AppMode;
  onModeChange: (m: AppMode) => void;
}

const SPEED_OPTIONS: ReadonlyArray<1 | 2 | 4> = [1, 2, 4];

const PROVIDER_LEGEND: ReadonlyArray<{
  id: DecisionProvider;
  label: string;
  badgeClass: string;
}> = [
  { id: 'clef-flash', label: 'clef-flash', badgeClass: 'badge-info' },
  { id: 'clef', label: 'clef', badgeClass: 'badge-ok' },
  { id: 'gemini-decision-1', label: 'gemini-decision-1', badgeClass: 'badge-watch' },
  { id: 'rules', label: 'rules', badgeClass: 'badge-warn' },
  { id: 'recorded', label: 'recorded', badgeClass: '' },
  { id: 'cached', label: 'cached', badgeClass: '' },
];

export function HeaderBar({ mode, onModeChange }: HeaderBarProps) {
  const snapshot = useSwarmStore((s) => s.snapshot);
  const budget = useSwarmStore((s) => s.budget);
  const role = useSwarmStore((s) => s.role);
  const setRole = useSwarmStore((s) => s.setRole);
  const scenarioId = useSwarmStore((s) => s.scenarioId);
  const setScenarioId = useSwarmStore((s) => s.setScenarioId);
  const sendCommand = useSwarmStore((s) => s.sendCommand);
  const connectionState = useSwarmStore((s) => s.connectionState);
  const usingMock = useSwarmStore((s) => s.usingMock);
  const overrideDrawerOpen = useSwarmStore((s) => s.overrideDrawerOpen);
  const setOverrideDrawerOpen = useSwarmStore((s) => s.setOverrideDrawerOpen);

  const isLive = mode === 'live';
  const running = snapshot?.running ?? false;
  const currentSpeed = snapshot?.speed ?? 1;
  const pendingOverrides =
    snapshot?.overrides.filter((o) => o.status === 'pending').length ?? 0;

  const remainingPct = Math.max(
    0,
    Math.round(
      ((budget.cfNeuronsCap - budget.cfNeuronsUsed) /
        Math.max(1, budget.cfNeuronsCap)) *
        100,
    ),
  );
  const budgetBadgeClass =
    remainingPct > 50
      ? 'badge-ok'
      : remainingPct >= 20
        ? 'badge-watch'
        : 'badge-crit';

  let connLabel = 'connecting';
  let connBadgeClass = 'badge-info';
  let connIcon = <IconAlert size={12} />;

  if (usingMock) {
    connLabel = 'mock SSE';
    connBadgeClass = 'badge-watch';
    connIcon = <IconAlert size={12} />;
  } else if (connectionState === 'connected') {
    connLabel = 'connected';
    connBadgeClass = 'badge-ok';
    connIcon = <IconCheck size={12} />;
  } else if (connectionState === 'reconnecting') {
    connLabel = 'reconnecting';
    connBadgeClass = 'badge-watch';
    connIcon = <IconAlert size={12} />;
  } else if (connectionState === 'error') {
    connLabel = 'error';
    connBadgeClass = 'badge-crit';
    connIcon = <IconAlert size={12} />;
  }

  const handleScenarioChange = (e: ChangeEvent<HTMLSelectElement>) => {
    const nextScenario = e.target.value;
    setScenarioId(nextScenario);
    if (!isLive) {
      void sendCommand({ type: 'reset', scenarioId: nextScenario });
    }
  };

  return (
    <header
      className="app-header"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '0.5rem',
      }}
    >
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '0.6rem',
        }}
      >
        {/* Brand & Connection Status */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '0.55rem',
            flexWrap: 'wrap',
          }}
        >
          <h1
            style={{
              margin: 0,
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.4rem',
              fontWeight: 800,
              fontSize: '1.05rem',
              letterSpacing: '0.04em',
              color: 'var(--text-primary)',
            }}
          >
            <IconShield size={18} />
            AEGIS SWARM
          </h1>
          <span className={`badge ${connBadgeClass}`} aria-live="polite">
            {connIcon}
            <span>{connLabel}</span>
          </span>
        </div>

        {/* Mode, Scenario & Demo Playback Controls */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem',
            flexWrap: 'wrap',
          }}
        >
          <div
            role="group"
            aria-label="Operation mode"
            style={{ display: 'inline-flex', gap: '0.25rem' }}
          >
            <button
              type="button"
              className={`btn btn-sm ${mode === 'demo' ? 'btn-primary' : ''}`}
              aria-pressed={mode === 'demo'}
              onClick={() => {
                onModeChange('demo');
              }}
            >
              /demo
            </button>
            <button
              type="button"
              className={`btn btn-sm ${mode === 'live' ? 'btn-primary' : ''}`}
              aria-pressed={mode === 'live'}
              onClick={() => {
                onModeChange('live');
              }}
            >
              /live
            </button>
          </div>

          {!isLive ? (
            <>
              <label
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.3rem',
                  fontSize: '0.78rem',
                  color: 'var(--text-secondary)',
                }}
              >
                <span>Scenario</span>
                <select
                  aria-label="Scenario"
                  value={scenarioId}
                  onChange={handleScenarioChange}
                  style={{
                    minBlockSize: '26px',
                    padding: '0.15rem 0.45rem',
                    fontFamily: 'inherit',
                    fontSize: '0.78rem',
                    fontWeight: 600,
                    color: 'var(--text-primary)',
                    background: 'var(--bg-elevated)',
                    border: '1px solid var(--border-strong)',
                    borderRadius: 'var(--radius-sm)',
                    cursor: 'pointer',
                  }}
                >
                  <option value="cloudburst">cloudburst</option>
                </select>
              </label>

              <div
                role="group"
                aria-label="Demo playback controls"
                style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}
              >
                <button
                  type="button"
                  className={`btn btn-sm ${running ? 'btn-primary' : ''}`}
                  aria-label={running ? 'Pause simulation' : 'Play simulation'}
                  onClick={() => {
                    void sendCommand({ type: running ? 'pause' : 'resume' });
                  }}
                >
                  {running ? <IconPause size={13} /> : <IconPlay size={13} />}
                  <span>{running ? 'Pause' : 'Play'}</span>
                </button>

                {SPEED_OPTIONS.map((spd) => (
                  <button
                    key={spd}
                    type="button"
                    className={`btn btn-sm ${currentSpeed === spd ? 'btn-primary' : ''}`}
                    aria-pressed={currentSpeed === spd}
                    onClick={() => {
                      void sendCommand({ type: 'speed', speed: spd });
                    }}
                  >
                    {spd}×
                  </button>
                ))}

                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    void sendCommand({ type: 'reset' });
                  }}
                >
                  Reset
                </button>
              </div>
            </>
          ) : (
            <span className="badge badge-info">Real-time 1× Telemetry</span>
          )}
        </div>

        {/* Role, Overrides & Clef Budget Meter */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem',
            flexWrap: 'wrap',
          }}
        >
          <div
            role="group"
            aria-label="User role"
            style={{ display: 'inline-flex', gap: '0.25rem' }}
          >
            <button
              type="button"
              className={`btn btn-sm ${role === 'commander' ? 'btn-primary' : ''}`}
              aria-pressed={role === 'commander'}
              onClick={() => {
                setRole('commander');
              }}
            >
              Commander
            </button>
            <button
              type="button"
              className={`btn btn-sm ${role === 'observer' ? 'btn-primary' : ''}`}
              aria-pressed={role === 'observer'}
              onClick={() => {
                setRole('observer');
              }}
            >
              Observer
            </button>
          </div>

          <button
            type="button"
            className={`btn btn-sm ${overrideDrawerOpen ? 'btn-primary' : ''}`}
            aria-expanded={overrideDrawerOpen}
            onClick={() => {
              setOverrideDrawerOpen(!overrideDrawerOpen);
            }}
          >
            <span>Overrides</span>
            <span
              className={`badge ${pendingOverrides > 0 ? 'badge-warn' : ''}`}
            >
              {pendingOverrides}
            </span>
          </button>

          <div
            aria-label="Clef budget meter"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.4rem',
              padding: '0.2rem 0.45rem',
              background: 'var(--bg-inset)',
              border: '1px solid var(--border-subtle)',
              borderRadius: 'var(--radius-sm)',
            }}
          >
            <span className={`badge ${budgetBadgeClass}`}>
              <IconShield size={12} />
              <span>Clef {remainingPct}%</span>
            </span>
            <progress
              max={100}
              value={remainingPct}
              aria-label={`Clef budget remaining: ${String(remainingPct)}%`}
              style={{ inlineSize: '64px', blockSize: '8px' }}
            />
          </div>
        </div>
      </div>

      {/* Honest-Scope Banner & Provider Legend */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '0.5rem',
          paddingBlockStart: '0.4rem',
          borderBlockStart: '1px solid var(--border-subtle)',
        }}
      >
        <div
          role="note"
          className="badge badge-info"
          style={{
            whiteSpace: 'normal',
            fontFamily: 'var(--font-sans)',
            fontSize: '0.76rem',
            fontWeight: 600,
            padding: '0.25rem 0.6rem',
          }}
        >
          <IconAlert size={13} />
          <span>
            {isLive
              ? 'Real Open-Meteo weather & GloFAS river data · Simulated fleet & stock · Illustrative flood zones'
              : 'Simulated fleet, stock & demo storm · Real Open-Meteo weather & GloFAS river data in Live · Illustrative flood zones'}
          </span>
        </div>

        <div
          aria-label="Decision provider legend"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: '0.3rem',
          }}
        >
          <span
            style={{
              fontSize: '0.72rem',
              fontWeight: 600,
              color: 'var(--text-muted)',
              marginInlineEnd: '0.15rem',
            }}
          >
            Providers:
          </span>
          {PROVIDER_LEGEND.map((p) => (
            <span
              key={p.id}
              className={`badge ${p.badgeClass}`.trim()}
              style={{ borderRadius: 'var(--radius-sm)', fontWeight: 500, opacity: 0.9 }}
            >
              {p.label}
            </span>
          ))}
        </div>
      </div>
    </header>
  );
}
