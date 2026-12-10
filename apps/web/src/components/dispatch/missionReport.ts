import { formatSimTime } from '../../lib/formatters.js';
import type {
  AgentEvent,
  DecisionProvider,
  OverrideItem,
  WorldSnapshot,
} from '../../types/contracts.js';

export interface MissionReportData {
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

/** Builds a structured JSON mission report from the current snapshot and event timeline. */
export function buildMissionReport(
  snapshot: WorldSnapshot,
  events: readonly AgentEvent[],
): MissionReportData {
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

/** Renders a `MissionReportData` object as human-readable Markdown. */
export function formatMissionReportMarkdown(report: MissionReportData): string {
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
    lines.push(
      ``,
      `## Situation Brief (${report.brief.source})`,
      ``,
      `**${report.brief.headline}**`,
    );
    if (report.brief.bullets.length > 0) {
      lines.push(``, `### Highlights`);
      for (const b of report.brief.bullets) lines.push(`- ${b}`);
    }
    if (report.brief.risks.length > 0) {
      lines.push(``, `### Risks`);
      for (const r of report.brief.risks) lines.push(`- ${r}`);
    }
    if (report.brief.nextActions.length > 0) {
      lines.push(``, `### Next Actions`);
      for (const a of report.brief.nextActions) lines.push(`- ${a}`);
    }
  }

  return lines.join('\n');
}

export function triggerClientDownload(filename: string, content: string, mimeType: string): void {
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
