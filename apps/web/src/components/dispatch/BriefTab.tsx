import { formatSimTime } from '../../lib/formatters.js';
import type { AgentEvent, WorldSnapshot } from '../../types/contracts.js';
import {
  buildMissionReport,
  formatMissionReportMarkdown,
  triggerClientDownload,
} from './missionReport.js';

export interface BriefTabProps {
  panelId: string;
  tabId: string;
  snapshot: WorldSnapshot | null;
  events: readonly AgentEvent[];
  briefLoading: boolean;
  onGenerateBrief: () => Promise<void>;
}

export function BriefTab({
  panelId,
  tabId,
  snapshot,
  events,
  briefLoading,
  onGenerateBrief,
}: BriefTabProps) {
  const brief = snapshot?.brief ?? null;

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
    triggerClientDownload(
      filename,
      formatMissionReportMarkdown(report),
      'text/markdown;charset=utf-8',
    );
  };

  return (
    <div
      id={panelId}
      role="tabpanel"
      aria-labelledby={tabId}
      style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}
    >
      <div
        className="subpanel-card"
        style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', padding: '0.6rem' }}
      >
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={!snapshot || briefLoading}
          aria-busy={briefLoading}
          onClick={() => {
            void onGenerateBrief();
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
          className="subpanel-card"
          style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '0.5rem',
            }}
          >
            <span
              className={`badge ${brief.source === 'gemini-4-hydrogen' ? 'badge-info' : 'badge'}`}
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
              <h4
                style={{
                  margin: '0 0 0.25rem',
                  fontSize: '0.78rem',
                  color: 'var(--text-secondary)',
                }}
              >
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
              <h4
                style={{
                  margin: '0 0 0.25rem',
                  fontSize: '0.78rem',
                  color: 'var(--status-warn)',
                }}
              >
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
              <h4
                style={{
                  margin: '0 0 0.25rem',
                  fontSize: '0.78rem',
                  color: 'var(--status-ok)',
                }}
              >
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
  );
}
