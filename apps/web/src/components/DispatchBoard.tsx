import { useId, useState, type KeyboardEvent } from 'react';
import { formatSimTime } from '../lib/formatters.js';
import { useSwarmStore } from '../store/useSwarmStore.js';
import type { RoutePlan } from '../types/contracts.js';
import { BriefTab } from './dispatch/BriefTab.js';
import { DepotsTab } from './dispatch/DepotsTab.js';
import { FleetTab } from './dispatch/FleetTab.js';
import { RequestsTab } from './dispatch/RequestsTab.js';

type DispatchTabId = 'fleet' | 'depots' | 'requests' | 'brief';

const TABS: ReadonlyArray<{ id: DispatchTabId; label: string }> = [
  { id: 'fleet', label: 'Fleet & Routes' },
  { id: 'depots', label: 'Depots & Stock' },
  { id: 'requests', label: 'Relief Requests' },
  { id: 'brief', label: 'Situation Brief' },
];

/**
 * Right-hand Mission Control panel displaying fleet routes, active hazards,
 * depot inventory, purchase orders, relief request creation, and Gemini briefs.
 */
export function DispatchBoard() {
  const snapshot = useSwarmStore((s) => s.snapshot);
  const events = useSwarmStore((s) => s.events);
  const sendCommand = useSwarmStore((s) => s.sendCommand);
  const generateBrief = useSwarmStore((s) => s.generateBrief);
  const briefLoading = useSwarmStore((s) => s.briefLoading);
  const activeMobileTab = useSwarmStore((s) => s.activeMobileTab);

  const [activeTab, setActiveTab] = useState<DispatchTabId>('fleet');
  const baseId = useId();

  const routesById = new Map<string, RoutePlan>((snapshot?.routes ?? []).map((r) => [r.id, r]));

  const handleTabKeyDown = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex: number | null = null;
    if (e.key === 'ArrowRight') nextIndex = (index + 1) % TABS.length;
    else if (e.key === 'ArrowLeft') nextIndex = (index - 1 + TABS.length) % TABS.length;
    else if (e.key === 'Home') nextIndex = 0;
    else if (e.key === 'End') nextIndex = TABS.length - 1;

    if (nextIndex !== null) {
      e.preventDefault();
      const targetTab = TABS[nextIndex];
      if (targetTab) {
        setActiveTab(targetTab.id);
        document.getElementById(`${baseId}-tab-${targetTab.id}`)?.focus();
      }
    }
  };

  return (
    <aside
      aria-label="Dispatch Board"
      className={`panel${activeMobileTab !== 'dispatch' ? ' mobile-hidden' : ''}`}
    >
      <div className="panel-header">
        <h2 className="panel-title">Dispatch Board</h2>
        {snapshot && <span className="badge badge-info">{formatSimTime(snapshot.simTime)}</span>}
      </div>

      <div
        role="tablist"
        aria-label="Dispatch Board Sections"
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: '0.35rem',
          padding: '0.5rem 0.75rem',
          borderBlockEnd: '1px solid var(--border-subtle)',
          background: 'var(--bg-inset)',
        }}
      >
        {TABS.map((tab, idx) => {
          const isSelected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              id={`${baseId}-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={isSelected}
              aria-controls={`${baseId}-panel-${tab.id}`}
              tabIndex={isSelected ? 0 : -1}
              className={`btn btn-sm${isSelected ? ' btn-primary' : ''}`}
              onClick={() => {
                setActiveTab(tab.id);
              }}
              onKeyDown={(e) => {
                handleTabKeyDown(e, idx);
              }}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      <div className="panel-body">
        {activeTab === 'fleet' && (
          <FleetTab
            panelId={`${baseId}-panel-fleet`}
            tabId={`${baseId}-tab-fleet`}
            vehicles={snapshot?.vehicles ?? []}
            routesById={routesById}
            hazards={snapshot?.hazards ?? []}
          />
        )}

        {activeTab === 'depots' && (
          <DepotsTab
            panelId={`${baseId}-panel-depots`}
            tabId={`${baseId}-tab-depots`}
            depots={snapshot?.depots ?? []}
            orders={snapshot?.orders ?? []}
          />
        )}

        {activeTab === 'requests' && (
          <RequestsTab
            baseId={baseId}
            panelId={`${baseId}-panel-requests`}
            tabId={`${baseId}-tab-requests`}
            camps={snapshot?.camps ?? []}
            requests={snapshot?.requests ?? []}
            onSendCommand={sendCommand}
          />
        )}

        {activeTab === 'brief' && (
          <BriefTab
            panelId={`${baseId}-panel-brief`}
            tabId={`${baseId}-tab-brief`}
            snapshot={snapshot}
            events={events}
            briefLoading={briefLoading}
            onGenerateBrief={generateBrief}
          />
        )}
      </div>
    </aside>
  );
}
