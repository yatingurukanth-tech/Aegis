import { useEffect } from 'react';
import { DecisionModal } from './components/DecisionModal.js';
import { DispatchBoard } from './components/DispatchBoard.js';
import { HeaderBar } from './components/HeaderBar.js';
import { MapCanvas } from './components/MapCanvas.js';
import { OverrideDrawer } from './components/OverrideDrawer.js';
import { SwarmPanel } from './components/SwarmPanel.js';
import { TimelinePanel } from './components/TimelinePanel.js';
import { WeatherCharts } from './components/WeatherCharts.js';
import { useAppRoute } from './lib/router.js';
import { useSwarmStore, type MobileTab } from './store/useSwarmStore.js';

const MOBILE_TABS: ReadonlyArray<{ id: MobileTab; label: string }> = [
  { id: 'map', label: 'Map & Weather' },
  { id: 'swarm', label: 'Swarm (4)' },
  { id: 'dispatch', label: 'Dispatch' },
  { id: 'timeline', label: 'Timeline' },
];

export function App() {
  const { mode, navigateMode } = useAppRoute();
  const initSession = useSwarmStore((s) => s.initSession);
  const cleanup = useSwarmStore((s) => s.cleanup);
  const activeMobileTab = useSwarmStore((s) => s.activeMobileTab);
  const setActiveMobileTab = useSwarmStore((s) => s.setActiveMobileTab);
  const lastError = useSwarmStore((s) => s.lastError);
  const clearError = useSwarmStore((s) => s.clearError);

  useEffect(() => {
    void initSession(mode);
    return () => {
      cleanup();
    };
  }, [mode, initSession, cleanup]);

  return (
    <div className="app-shell">
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>

      <HeaderBar mode={mode} onModeChange={navigateMode} />

      {lastError ? (
        <div
          role="alert"
          aria-live="polite"
          style={{
            position: 'relative',
            zIndex: 1300,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '0.5rem',
            padding: '0.5rem 0.75rem',
            borderRadius: 'var(--radius-sm)',
            background: 'var(--status-crit-bg)',
            border: '1px solid var(--status-crit)',
            color: '#fecaca',
            fontSize: '0.84rem',
          }}
        >
          <span>{lastError}</span>
          <button
            type="button"
            className="btn btn-sm"
            aria-label="Dismiss error"
            onClick={clearError}
          >
            Dismiss
          </button>
        </div>
      ) : null}

      <nav className="mobile-nav-tabs" aria-label="Mission control sections">
        {MOBILE_TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            className={`btn btn-sm${activeMobileTab === tab.id ? ' btn-primary' : ''}`}
            aria-pressed={activeMobileTab === tab.id}
            onClick={() => {
              setActiveMobileTab(tab.id);
            }}
            style={{ flex: 1 }}
          >
            {tab.label}
          </button>
        ))}
      </nav>

      <main id="main-content" className="app-main" tabIndex={-1}>
        <div
          className={activeMobileTab === 'swarm' ? '' : 'mobile-hidden'}
          style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}
        >
          <SwarmPanel />
        </div>

        <div
          className={activeMobileTab === 'map' ? '' : 'mobile-hidden'}
          style={{ display: 'flex', flexDirection: 'column', gap: 'var(--gap-sm)', minHeight: 0 }}
        >
          <MapCanvas />
          <WeatherCharts />
        </div>

        <div
          className={activeMobileTab === 'dispatch' ? '' : 'mobile-hidden'}
          style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}
        >
          <DispatchBoard />
        </div>
        <div className={`app-timeline${activeMobileTab === 'timeline' ? '' : ' mobile-hidden'}`}>
          <TimelinePanel />
        </div>
      </main>

      <OverrideDrawer />
      <DecisionModal />
    </div>
  );
}
