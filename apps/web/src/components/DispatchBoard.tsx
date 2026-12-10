import { useId, useState, type KeyboardEvent, type SyntheticEvent } from 'react';
import { useSwarmStore } from '../store/useSwarmStore.js';
import type {
  AgentEvent,
  DecisionProvider,
  OverrideItem,
  RequestPriority,
  RoutePlan,
  StockInventory,
  StockItemKey,
  Vehicle,
  WorldSnapshot,
} from '../types/contracts.js';
import { IconAlert, IconCheck, IconPause, IconShield, IconTruck } from './Icons.js';

type DispatchTabId = 'fleet' | 'depots' | 'requests' | 'brief';

interface TabDef {
  id: DispatchTabId;
  label: string;
}

const TABS: readonly TabDef[] = [
  { id: 'fleet', label: 'Fleet & Routes' },
  { id: 'depots', label: 'Depots & Stock' },
  { id: 'requests', label: 'Relief Requests' },
  { id: 'brief', label: 'Situation Brief' },
];

const STOCK_LABELS: Record<StockItemKey, string> = {
  water_l: 'Water (L)',
  food_kits: 'Food kits',
  med_kits: 'Med kits',
  generators: 'Generators',
};

function formatSimTime(simTimeS: number): string {
  const mins = Math.floor(simTimeS / 60);
  const secs = Math.floor(simTimeS % 60);
  return `T+${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatItemsSummary(items: Partial<StockInventory>): string {
  const parts: string[] = [];
  if (items.water_l !== undefined && items.water_l > 0) {
    parts.push(`${String(items.water_l)} L water`);
  }
  if (items.food_kits !== undefined && items.food_kits > 0) {
    parts.push(`${String(items.food_kits)} food`);
  }
  if (items.med_kits !== undefined && items.med_kits > 0) {
    parts.push(`${String(items.med_kits)} med`);
  }
  if (items.generators !== undefined && items.generators > 0) {
    parts.push(`${String(items.generators)} gen`);
  }
  return parts.length > 0 ? parts.join(', ') : 'None';
}

function VehicleStateBadge({ state }: { state: Vehicle['state'] }) {
  switch (state) {
    case 'enroute':
    case 'returning':
      return (
        <span className="badge badge-info">
          <IconTruck size={12} />
          <span>{state}</span>
        </span>
      );
    case 'loading':
      return (
        <span className="badge badge-watch">
          <IconTruck size={12} />
          <span>{state}</span>
        </span>
      );
    case 'holding':
      return (
        <span className="badge badge-warn">
          <IconPause size={12} />
          <span>{state}</span>
        </span>
      );
    case 'delivered':
      return (
        <span className="badge badge-ok">
          <IconCheck size={12} />
          <span>{state}</span>
        </span>
      );
    case 'idle':
      return (
        <span className="badge">
          <IconShield size={12} />
          <span>{state}</span>
        </span>
      );
  }
}

function PriorityBadge({ priority }: { priority: RequestPriority }) {
  switch (priority) {
    case 'critical':
      return (
        <span className="badge badge-crit">
          <IconAlert size={12} />
          <span>{priority}</span>
        </span>
      );
    case 'high':
      return (
        <span className="badge badge-warn">
          <IconAlert size={12} />
          <span>{priority}</span>
        </span>
      );
    case 'normal':
      return <span className="badge badge-info">{priority}</span>;
    case 'low':
      return <span className="badge">{priority}</span>;
  }
}

interface MissionReportData {
  generatedAtIso: string;
  sessionId: string;
  mode: WorldSnapshot['mode'];
  scenarioId: string;
  simTime: number;
  kpis: {
    activeHazards: number;
    vehiclesTotal: number;
    vehiclesEnroute: number;
    vehiclesHolding: number;
    vehiclesDelivered: number;
    requestsTotal: number;
    requestsDelivered: number;
    purchaseOrdersTotal: number;
  };
  handoffCount: number;
  overridesTotal: number;
  overridesResolved: number;
  clefProviderBreakdown: Record<DecisionProvider, number>;
  brief: WorldSnapshot['brief'];
}

function buildMissionReport(snapshot: WorldSnapshot, events: AgentEvent[]): MissionReportData {
  const providerCounts: Record<DecisionProvider, number> = {
    'clef-flash': 0,
    clef: 0,
    'gemini-decision-1': 0,
    rules: 0,
    recorded: 0,
    cached: 0,
  };

  for (const dec of Object.values(snapshot.decisions)) {
    providerCounts[dec.provider] += 1;
  }

  const handoffCount = events.filter((e) => e.type === 'agent.handoff').length;
  const overridesResolved = snapshot.overrides.filter(
    (o: OverrideItem) => o.status !== 'pending',
  ).length;

  return {
    generatedAtIso: new Date().toISOString(),
    sessionId: snapshot.sessionId,
    mode: snapshot.mode,
    scenarioId: snapshot.scenarioId,
    simTime: snapshot.simTime,
    kpis: {
      activeHazards: snapshot.hazards.length,
      vehiclesTotal: snapshot.vehicles.length,
      vehiclesEnroute: snapshot.vehicles.filter((v) => v.state === 'enroute').length,
      vehiclesHolding: snapshot.vehicles.filter((v) => v.state === 'holding').length,
      vehiclesDelivered: snapshot.vehicles.filter((v) => v.state === 'delivered').length,
      requestsTotal: snapshot.requests.length,
      requestsDelivered: snapshot.requests.filter((r) => r.status === 'delivered').length,
      purchaseOrdersTotal: snapshot.orders.length,
    },
    handoffCount,
    overridesTotal: snapshot.overrides.length,
    overridesResolved,
    clefProviderBreakdown: providerCounts,
    brief: snapshot.brief,
  };
}

function formatMissionReportMarkdown(report: MissionReportData): string {
  const lines: string[] = [
    `# AEGIS SWARM Mission Report`,
    ``,
    `- **Generated:** ${report.generatedAtIso}`,
    `- **Session:** ${report.sessionId}`,
    `- **Mode:** ${report.mode}`,
    `- **Scenario:** ${report.scenarioId}`,
    `- **Sim Time:** ${formatSimTime(report.simTime)} (${String(report.simTime)}s)`,
    ``,
    `## Key Performance Indicators`,
    ``,
    `- Active Hazards: ${String(report.kpis.activeHazards)}`,
    `- Fleet Vehicles: ${String(report.kpis.vehiclesTotal)} (enroute: ${String(report.kpis.vehiclesEnroute)}, holding: ${String(report.kpis.vehiclesHolding)}, delivered: ${String(report.kpis.vehiclesDelivered)})`,
    `- Relief Requests: ${String(report.kpis.requestsTotal)} (delivered: ${String(report.kpis.requestsDelivered)})`,
    `- Purchase Orders: ${String(report.kpis.purchaseOrdersTotal)}`,
    `- Agent Handoffs: ${String(report.handoffCount)}`,
    `- Overrides Resolved: ${String(report.overridesResolved)} / ${String(report.overridesTotal)}`,
    ``,
    `## Clef Provider Breakdown`,
    ``,
    `- clef-flash: ${String(report.clefProviderBreakdown['clef-flash'])}`,
    `- clef: ${String(report.clefProviderBreakdown.clef)}`,
    `- gemini-decision-1: ${String(report.clefProviderBreakdown['gemini-decision-1'])}`,
    `- rules: ${String(report.clefProviderBreakdown.rules)}`,
    `- recorded: ${String(report.clefProviderBreakdown.recorded)}`,
    `- cached: ${String(report.clefProviderBreakdown.cached)}`,
  ];

  if (report.brief) {
    lines.push(``, `## Situation Brief (${report.brief.source})`, ``, `**${report.brief.headline}**`);
    if (report.brief.bullets.length > 0) {
      lines.push(``, `### Highlights`);
      for (const b of report.brief.bullets) {
        lines.push(`- ${b}`);
      }
    }
    if (report.brief.risks.length > 0) {
      lines.push(``, `### Risks`);
      for (const r of report.brief.risks) {
        lines.push(`- ${r}`);
      }
    }
    if (report.brief.nextActions.length > 0) {
      lines.push(``, `### Next Actions`);
      for (const a of report.brief.nextActions) {
        lines.push(`- ${a}`);
      }
    }
  }

  return lines.join('\n');
}

function triggerClientDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function DispatchBoard() {
  const snapshot = useSwarmStore((s) => s.snapshot);
  const events = useSwarmStore((s) => s.events);
  const sendCommand = useSwarmStore((s) => s.sendCommand);
  const generateBrief = useSwarmStore((s) => s.generateBrief);
  const briefLoading = useSwarmStore((s) => s.briefLoading);
  const activeMobileTab = useSwarmStore((s) => s.activeMobileTab);

  const [activeTab, setActiveTab] = useState<DispatchTabId>('fleet');

  // Create Relief Request form state
  const [selectedCampId, setSelectedCampId] = useState<string>('');
  const [priority, setPriority] = useState<RequestPriority>('high');
  const [waterL, setWaterL] = useState<number>(2000);
  const [foodKits, setFoodKits] = useState<number>(100);
  const [medKits, setMedKits] = useState<number>(40);
  const [generators, setGenerators] = useState<number>(1);
  const [note, setNote] = useState<string>('');
  const [formFeedback, setFormFeedback] = useState<string | null>(null);

  const baseId = useId();

  const camps = snapshot?.camps ?? [];
  const effectiveCampId =
    selectedCampId && camps.some((c) => c.id === selectedCampId)
      ? selectedCampId
      : (camps[0]?.id ?? '');

  const routesById = new Map<string, RoutePlan>(
    (snapshot?.routes ?? []).map((r) => [r.id, r]),
  );

  const handleTabKeyDown = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex: number | null = null;
    if (e.key === 'ArrowRight') {
      nextIndex = (index + 1) % TABS.length;
    } else if (e.key === 'ArrowLeft') {
      nextIndex = (index - 1 + TABS.length) % TABS.length;
    } else if (e.key === 'Home') {
      nextIndex = 0;
    } else if (e.key === 'End') {
      nextIndex = TABS.length - 1;
    }

    if (nextIndex !== null) {
      e.preventDefault();
      const targetTab = TABS[nextIndex];
      if (targetTab) {
        setActiveTab(targetTab.id);
        const btn = document.getElementById(`${baseId}-tab-${targetTab.id}`);
        btn?.focus();
      }
    }
  };

  const handleCreateRequest = (e: SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!effectiveCampId) {
      setFormFeedback('No destination camp is available.');
      return;
    }

    const items: Partial<StockInventory> = {};
    if (waterL > 0) items.water_l = waterL;
    if (foodKits > 0) items.food_kits = foodKits;
    if (medKits > 0) items.med_kits = medKits;
    if (generators > 0) items.generators = generators;

    if (Object.keys(items).length === 0) {
      setFormFeedback('Enter at least one item quantity greater than 0.');
      return;
    }

    const trimmedNote = note.trim();
    void sendCommand({
      type: 'create_request',
      campId: effectiveCampId,
      priority,
      items,
      ...(trimmedNote.length > 0 ? { note: trimmedNote } : {}),
    });

    setNote('');
    setFormFeedback(`Queued ${priority} relief request for ${effectiveCampId}.`);
  };

  const handleDownloadJson = () => {
    if (!snapshot) return;
    const report = buildMissionReport(snapshot, events);
    const filename = `aegis-mission-report-${snapshot.scenarioId}-${String(snapshot.simTime)}.json`;
    triggerClientDownload(filename, JSON.stringify(report, null, 2), 'application/json');
  };

  const handleDownloadMd = () => {
    if (!snapshot) return;
    const report = buildMissionReport(snapshot, events);
    const filename = `aegis-mission-report-${snapshot.scenarioId}-${String(snapshot.simTime)}.md`;
    triggerClientDownload(filename, formatMissionReportMarkdown(report), 'text/markdown;charset=utf-8');
  };

  const vehicles = snapshot?.vehicles ?? [];
  const hazards = snapshot?.hazards ?? [];
  const depots = snapshot?.depots ?? [];
  const orders = snapshot?.orders ?? [];
  const requests = snapshot?.requests ?? [];
  const brief = snapshot?.brief ?? null;

  return (
    <aside
      aria-label="Dispatch Board"
      className={`panel${activeMobileTab !== 'dispatch' ? ' mobile-hidden' : ''}`}
    >
      <div className="panel-header">
        <h2 className="panel-title">Dispatch Board</h2>
        {snapshot && (
          <span className="badge badge-info">{formatSimTime(snapshot.simTime)}</span>
        )}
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
          <div
            id={`${baseId}-panel-fleet`}
            role="tabpanel"
            aria-labelledby={`${baseId}-tab-fleet`}
            style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}
          >
            <div
              tabIndex={0}
              role="region"
              aria-label="Fleet and active routes"
              className="table-wrapper"
            >
              <table className="data-table">
                <caption>Fleet &amp; Active Routes ({String(vehicles.length)})</caption>
                <thead>
                  <tr>
                    <th scope="col">Vehicle</th>
                    <th scope="col">Type</th>
                    <th scope="col">State</th>
                    <th scope="col">Progress</th>
                    <th scope="col">Route</th>
                    <th scope="col">Hazards Hit</th>
                    <th scope="col">Why</th>
                  </tr>
                </thead>
                <tbody>
                  {vehicles.length === 0 ? (
                    <tr>
                      <td colSpan={7}>No vehicles assigned.</td>
                    </tr>
                  ) : (
                    vehicles.map((v) => {
                      const route = v.routeId ? routesById.get(v.routeId) : undefined;
                      const hazardsHitText = route
                        ? route.hazardsHit.length > 0
                          ? route.hazardsHit.join(', ')
                          : 'None'
                        : '—';
                      return (
                        <tr key={v.id}>
                          <th scope="row" style={{ whiteSpace: 'nowrap' }}>{v.id}</th>
                          <td>{v.type}</td>
                          <td>
                            <VehicleStateBadge state={v.state} />
                          </td>
                          <td>
                            {String(Math.round(v.progressM))} m
                            {route ? ` / ${String(Math.round(route.distanceM))} m` : ''}
                          </td>
                          <td>
                            {route ? (
                              <span
                                className={`badge ${
                                  route.variant === 'detour' ? 'badge-warn' : 'badge-ok'
                                }`}
                              >
                                {route.variant}
                              </span>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td>{hazardsHitText}</td>
                          <td>{route?.reason ?? '—'}</td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            <div
              tabIndex={0}
              role="region"
              aria-label="Active hazards"
              className="table-wrapper"
            >
              <table className="data-table">
                <caption>Active Hazards ({String(hazards.length)})</caption>
                <thead>
                  <tr>
                    <th scope="col">Hazard</th>
                    <th scope="col">Zone</th>
                    <th scope="col">Level</th>
                    <th scope="col">Activated</th>
                  </tr>
                </thead>
                <tbody>
                  {hazards.length === 0 ? (
                    <tr>
                      <td colSpan={4}>No active hazards.</td>
                    </tr>
                  ) : (
                    hazards.map((h) => (
                      <tr key={h.id}>
                        <th scope="row">{h.id}</th>
                        <td>{h.zoneId}</td>
                        <td>
                          <span className="badge badge-crit">
                            <IconAlert size={12} />
                            <span>L{String(h.level)}</span>
                          </span>
                        </td>
                        <td>{formatSimTime(h.activatedSim)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {activeTab === 'depots' && (
          <div
            id={`${baseId}-panel-depots`}
            role="tabpanel"
            aria-labelledby={`${baseId}-tab-depots`}
            style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}
          >
            <div
              tabIndex={0}
              role="region"
              aria-label="Depot stock inventory"
              className="table-wrapper"
            >
              <table className="data-table">
                <caption>Depots &amp; Stock ({String(depots.length)})</caption>
                <thead>
                  <tr>
                    <th scope="col">Depot</th>
                    <th scope="col">Water (L)</th>
                    <th scope="col">Food Kits</th>
                    <th scope="col">Med Kits</th>
                    <th scope="col">Generators</th>
                  </tr>
                </thead>
                <tbody>
                  {depots.length === 0 ? (
                    <tr>
                      <td colSpan={5}>No depot inventory available.</td>
                    </tr>
                  ) : (
                    depots.map((d) => (
                      <tr key={d.id}>
                        <th scope="row">{d.name}</th>
                        <td>{d.stock.water_l.toLocaleString()}</td>
                        <td>{d.stock.food_kits.toLocaleString()}</td>
                        <td>{d.stock.med_kits.toLocaleString()}</td>
                        <td>{d.stock.generators.toLocaleString()}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div
              tabIndex={0}
              role="region"
              aria-label="Purchase orders"
              className="table-wrapper"
            >
              <table className="data-table">
                <caption>Purchase Orders ({String(orders.length)})</caption>
                <thead>
                  <tr>
                    <th scope="col">Order</th>
                    <th scope="col">Request</th>
                    <th scope="col">Split Lines</th>
                    <th scope="col">Supply Rationale</th>
                  </tr>
                </thead>
                <tbody>
                  {orders.length === 0 ? (
                    <tr>
                      <td colSpan={4}>No purchase orders issued yet.</td>
                    </tr>
                  ) : (
                    orders.map((o) => (
                      <tr key={o.id}>
                        <th scope="row">{o.id}</th>
                        <td>{o.requestId}</td>
                        <td>
                          {o.lines.length === 0 ? (
                            'None'
                          ) : (
                            <ul style={{ margin: 0, paddingInlineStart: '1rem' }}>
                              {o.lines.map((line, idx) => (
                                <li key={`${o.id}-${line.depotId}-${line.item}-${String(idx)}`}>
                                  {line.depotId}: {String(line.qty)} {STOCK_LABELS[line.item]}
                                </li>
                              ))}
                            </ul>
                          )}
                        </td>
                        <td>{o.rationale}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {activeTab === 'requests' && (
          <div
            id={`${baseId}-panel-requests`}
            role="tabpanel"
            aria-labelledby={`${baseId}-tab-requests`}
            style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}
          >
            <form
              onSubmit={handleCreateRequest}
              aria-label="Create Relief Request"
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '0.6rem',
                padding: '0.75rem',
                background: 'var(--bg-inset)',
                border: '1px solid var(--border-subtle)',
                borderRadius: 'var(--radius-sm)',
              }}
            >
              <h3 style={{ margin: 0, fontSize: '0.85rem' }}>Create Relief Request</h3>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                  gap: '0.5rem',
                }}
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                  <label htmlFor={`${baseId}-camp`} style={{ fontSize: '0.76rem' }}>
                    Camp
                  </label>
                  <select
                    id={`${baseId}-camp`}
                    value={effectiveCampId}
                    onChange={(e) => {
                      setSelectedCampId(e.target.value);
                    }}
                    style={{
                      background: 'var(--bg-elevated)',
                      color: 'var(--text-primary)',
                      border: '1px solid var(--border-strong)',
                      borderRadius: 'var(--radius-sm)',
                      padding: '0.3rem 0.45rem',
                    }}
                  >
                    {camps.length === 0 ? (
                      <option value="">No camps</option>
                    ) : (
                      camps.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))
                    )}
                  </select>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                  <label htmlFor={`${baseId}-priority`} style={{ fontSize: '0.76rem' }}>
                    Priority
                  </label>
                  <select
                    id={`${baseId}-priority`}
                    value={priority}
                    onChange={(e) => {
                      setPriority(e.target.value as RequestPriority);
                    }}
                    style={{
                      background: 'var(--bg-elevated)',
                      color: 'var(--text-primary)',
                      border: '1px solid var(--border-strong)',
                      borderRadius: 'var(--radius-sm)',
                      padding: '0.3rem 0.45rem',
                    }}
                  >
                    <option value="low">low</option>
                    <option value="normal">normal</option>
                    <option value="high">high</option>
                    <option value="critical">critical</option>
                  </select>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                  <label htmlFor={`${baseId}-water`} style={{ fontSize: '0.76rem' }}>
                    Water (L)
                  </label>
                  <input
                    id={`${baseId}-water`}
                    type="number"
                    min={0}
                    step={100}
                    value={waterL}
                    onChange={(e) => {
                      setWaterL(Math.max(0, Number(e.target.value) || 0));
                    }}
                    style={{
                      background: 'var(--bg-elevated)',
                      color: 'var(--text-primary)',
                      border: '1px solid var(--border-strong)',
                      borderRadius: 'var(--radius-sm)',
                      padding: '0.3rem 0.45rem',
                    }}
                  />
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                  <label htmlFor={`${baseId}-food`} style={{ fontSize: '0.76rem' }}>
                    Food kits
                  </label>
                  <input
                    id={`${baseId}-food`}
                    type="number"
                    min={0}
                    step={10}
                    value={foodKits}
                    onChange={(e) => {
                      setFoodKits(Math.max(0, Number(e.target.value) || 0));
                    }}
                    style={{
                      background: 'var(--bg-elevated)',
                      color: 'var(--text-primary)',
                      border: '1px solid var(--border-strong)',
                      borderRadius: 'var(--radius-sm)',
                      padding: '0.3rem 0.45rem',
                    }}
                  />
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                  <label htmlFor={`${baseId}-med`} style={{ fontSize: '0.76rem' }}>
                    Med kits
                  </label>
                  <input
                    id={`${baseId}-med`}
                    type="number"
                    min={0}
                    step={5}
                    value={medKits}
                    onChange={(e) => {
                      setMedKits(Math.max(0, Number(e.target.value) || 0));
                    }}
                    style={{
                      background: 'var(--bg-elevated)',
                      color: 'var(--text-primary)',
                      border: '1px solid var(--border-strong)',
                      borderRadius: 'var(--radius-sm)',
                      padding: '0.3rem 0.45rem',
                    }}
                  />
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                  <label htmlFor={`${baseId}-gen`} style={{ fontSize: '0.76rem' }}>
                    Generators
                  </label>
                  <input
                    id={`${baseId}-gen`}
                    type="number"
                    min={0}
                    step={1}
                    value={generators}
                    onChange={(e) => {
                      setGenerators(Math.max(0, Number(e.target.value) || 0));
                    }}
                    style={{
                      background: 'var(--bg-elevated)',
                      color: 'var(--text-primary)',
                      border: '1px solid var(--border-strong)',
                      borderRadius: 'var(--radius-sm)',
                      padding: '0.3rem 0.45rem',
                    }}
                  />
                </div>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                <label htmlFor={`${baseId}-note`} style={{ fontSize: '0.76rem' }}>
                  Note
                </label>
                <input
                  id={`${baseId}-note`}
                  type="text"
                  maxLength={280}
                  value={note}
                  placeholder="Optional field note (max 280 chars)"
                  onChange={(e) => {
                    setNote(e.target.value);
                  }}
                  style={{
                    background: 'var(--bg-elevated)',
                    color: 'var(--text-primary)',
                    border: '1px solid var(--border-strong)',
                    borderRadius: 'var(--radius-sm)',
                    padding: '0.3rem 0.45rem',
                  }}
                />
              </div>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
                <button type="submit" className="btn btn-primary btn-sm" disabled={!effectiveCampId}>
                  Submit Request
                </button>
                {formFeedback && (
                  <span role="status" style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                    {formFeedback}
                  </span>
                )}
              </div>
            </form>

            <div
              tabIndex={0}
              role="region"
              aria-label="Relief requests"
              className="table-wrapper"
            >
              <table className="data-table">
                <caption>Relief Requests ({String(requests.length)})</caption>
                <thead>
                  <tr>
                    <th scope="col">Request</th>
                    <th scope="col">Camp</th>
                    <th scope="col">Priority</th>
                    <th scope="col">Status</th>
                    <th scope="col">Items</th>
                    <th scope="col">Note</th>
                  </tr>
                </thead>
                <tbody>
                  {requests.length === 0 ? (
                    <tr>
                      <td colSpan={6}>No relief requests yet.</td>
                    </tr>
                  ) : (
                    requests.map((r) => (
                      <tr key={r.id}>
                        <th scope="row">{r.id}</th>
                        <td>{r.campId}</td>
                        <td>
                          <PriorityBadge priority={r.priority} />
                        </td>
                        <td>
                          <span className="badge">{r.status ?? 'pending'}</span>
                        </td>
                        <td>{formatItemsSummary(r.items)}</td>
                        <td>{r.note ?? '—'}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {activeTab === 'brief' && (
          <div
            id={`${baseId}-panel-brief`}
            role="tabpanel"
            aria-labelledby={`${baseId}-tab-brief`}
            style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}
          >
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: '0.5rem',
                padding: '0.6rem',
                background: 'var(--bg-inset)',
                border: '1px solid var(--border-subtle)',
                borderRadius: 'var(--radius-sm)',
              }}
            >
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={!snapshot || briefLoading}
                aria-busy={briefLoading}
                onClick={() => {
                  void generateBrief();
                }}
              >
                {briefLoading ? 'Generating Brief…' : 'Generate Brief (Gemini)'}
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={!snapshot}
                onClick={handleDownloadJson}
              >
                Download Report (.json)
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={!snapshot}
                onClick={handleDownloadMd}
              >
                Download Report (.md)
              </button>
            </div>

            {brief ? (
              <article
                aria-label="Situation Brief"
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.65rem',
                  padding: '0.75rem',
                  background: 'var(--bg-inset)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: 'var(--radius-sm)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
                  <span
                    className={`badge ${
                      brief.source === 'gemini-4-hydrogen' ? 'badge-info' : 'badge'
                    }`}
                  >
                    {brief.source}
                  </span>
                  <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                    {formatSimTime(brief.generatedAtSim)}
                  </span>
                </div>

                <h3 style={{ margin: 0, fontSize: '0.92rem' }}>{brief.headline}</h3>

                {brief.bullets.length > 0 && (
                  <section aria-label="Key highlights">
                    <h4 style={{ margin: '0 0 0.25rem', fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                      Highlights
                    </h4>
                    <ul style={{ margin: 0, paddingInlineStart: '1.15rem' }}>
                      {brief.bullets.map((b, i) => (
                        <li key={`bullet-${String(i)}`}>{b}</li>
                      ))}
                    </ul>
                  </section>
                )}

                {brief.risks.length > 0 && (
                  <section aria-label="Active risks">
                    <h4 style={{ margin: '0 0 0.25rem', fontSize: '0.78rem', color: 'var(--status-warn)' }}>
                      Risks
                    </h4>
                    <ul style={{ margin: 0, paddingInlineStart: '1.15rem' }}>
                      {brief.risks.map((r, i) => (
                        <li key={`risk-${String(i)}`}>{r}</li>
                      ))}
                    </ul>
                  </section>
                )}

                {brief.nextActions.length > 0 && (
                  <section aria-label="Recommended next actions">
                    <h4 style={{ margin: '0 0 0.25rem', fontSize: '0.78rem', color: 'var(--status-ok)' }}>
                      Next Actions
                    </h4>
                    <ul style={{ margin: 0, paddingInlineStart: '1.15rem' }}>
                      {brief.nextActions.map((a, i) => (
                        <li key={`action-${String(i)}`}>{a}</li>
                      ))}
                    </ul>
                  </section>
                )}
              </article>
            ) : (
              <p style={{ margin: 0, color: 'var(--text-secondary)' }}>
                Situation brief not generated yet.
              </p>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
