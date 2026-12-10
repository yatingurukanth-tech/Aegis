import { useEffect, useRef } from 'react';
import { clampPct, providerBadgeClass } from '../lib/formatters.js';
import { useSwarmStore } from '../store/useSwarmStore.js';
import type { Answer } from '../types/contracts.js';
import { IconAlert, IconClose } from './Icons.js';

function renderAnswerDetails(answer: Answer) {
  if (answer.type === 'noul') {
    const pct = clampPct(answer.p);
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
        <div style={{ fontFamily: 'var(--font-mono)', fontSize: '0.78rem' }}>
          Yes/No probability: <strong>{(answer.p * 100).toFixed(1)}%</strong> (confidence{' '}
          {(answer.confidence * 100).toFixed(0)}%)
        </div>
        <div
          role="progressbar"
          aria-label="Yes/No probability"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
          style={{
            blockSize: '6px',
            background: 'var(--bg-inset)',
            borderRadius: '999px',
            overflow: 'hidden',
          }}
        >
          <div
            style={{
              inlineSize: `${String(pct)}%`,
              blockSize: '100%',
              background: 'var(--accent-primary)',
            }}
          />
        </div>
      </div>
    );
  }

  if (answer.type === 'choice') {
    const entries = Object.entries(answer.probs);
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
        <div style={{ fontFamily: 'var(--font-mono)', fontSize: '0.78rem' }}>
          Top: <strong>{answer.top}</strong> (confidence {(answer.confidence * 100).toFixed(0)}%)
        </div>
        {entries.map(([option, prob]) => {
          const pct = clampPct(prob);
          return (
            <div
              key={option}
              style={{
                display: 'grid',
                gridTemplateColumns: 'minmax(80px, 120px) 1fr 48px',
                alignItems: 'center',
                gap: '0.4rem',
                fontSize: '0.75rem',
              }}
            >
              <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--text-secondary)' }}>
                {option}
              </span>
              <div
                role="progressbar"
                aria-label={`${option} probability`}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={pct}
                style={{
                  blockSize: '6px',
                  background: 'var(--bg-inset)',
                  borderRadius: '999px',
                  overflow: 'hidden',
                }}
              >
                <div
                  style={{
                    inlineSize: `${String(pct)}%`,
                    blockSize: '100%',
                    background:
                      option === answer.top ? 'var(--status-ok)' : 'var(--accent-primary)',
                  }}
                />
              </div>
              <span style={{ fontFamily: 'var(--font-mono)', textAlign: 'end' }}>{pct}%</span>
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
      <div style={{ fontFamily: 'var(--font-mono)', fontSize: '0.78rem' }}>
        Score level: <strong>{answer.level.toFixed(2)}</strong> (confidence{' '}
        {(answer.confidence * 100).toFixed(0)}%)
      </div>
      <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
        {answer.probs.map((prob, idx) => (
          <span key={idx} className="badge">
            L{String(idx)}: {(prob * 100).toFixed(0)}%
          </span>
        ))}
      </div>
    </div>
  );
}

export function DecisionModal() {
  const inspectedDecisionId = useSwarmStore((s) => s.inspectedDecisionId);
  const snapshot = useSwarmStore((s) => s.snapshot);
  const inspectDecision = useSwarmStore((s) => s.inspectDecision);

  const dialogRef = useRef<HTMLDialogElement | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (inspectedDecisionId !== null) {
      if (!dialog.open && typeof dialog.showModal === 'function') {
        dialog.showModal();
      }
    } else if (dialog.open && typeof dialog.close === 'function') {
      dialog.close();
    }
  }, [inspectedDecisionId]);

  const decision =
    inspectedDecisionId !== null && snapshot !== null
      ? snapshot.decisions[inspectedDecisionId]
      : undefined;

  const tierLadder =
    decision !== undefined
      ? decision.ladder && decision.ladder.length > 0
        ? decision.ladder.join(' → ')
        : decision.provider
      : '';

  const answerEntries = decision !== undefined ? Object.entries(decision.answers) : [];
  const rulesBaselineEntries =
    decision?.rulesBaseline !== undefined ? Object.entries(decision.rulesBaseline) : [];

  return (
    <dialog
      ref={dialogRef}
      className="aegis-dialog"
      aria-labelledby="decision-modal-title"
      onClose={() => {
        if (inspectedDecisionId !== null) {
          inspectDecision(null);
        }
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) {
          inspectDecision(null);
        }
      }}
    >
      <div className="panel-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
          <h2 id="decision-modal-title" className="panel-title">
            Decision Inspector
          </h2>
          {decision !== undefined ? (
            <span className={providerBadgeClass(decision.provider)}>{decision.provider}</span>
          ) : null}
        </div>
        <button
          type="button"
          className="btn btn-sm"
          aria-label="Close decision inspector"
          onClick={() => {
            inspectDecision(null);
          }}
        >
          <IconClose size={16} />
          Close
        </button>
      </div>

      <div
        className="panel-body"
        style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}
      >
        {inspectedDecisionId === null ? null : decision === undefined ? (
          <div
            style={{
              padding: '1rem',
              background: 'var(--bg-inset)',
              border: '1px solid var(--border-subtle)',
              borderRadius: 'var(--radius-sm)',
              color: 'var(--text-secondary)',
            }}
          >
            <p style={{ margin: 0 }}>
              Decision record <code>{inspectedDecisionId}</code> is unavailable or has not been
              synced yet.
            </p>
          </div>
        ) : (
          <>
            <dl
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
                gap: '0.5rem',
                margin: 0,
                padding: '0.65rem',
                background: 'var(--bg-inset)',
                border: '1px solid var(--border-subtle)',
                borderRadius: 'var(--radius-sm)',
                fontSize: '0.8rem',
              }}
            >
              <div>
                <dt style={{ color: 'var(--text-muted)', fontSize: '0.72rem' }}>Decision ID</dt>
                <dd style={{ margin: 0, fontFamily: 'var(--font-mono)' }}>{decision.id}</dd>
              </div>
              <div>
                <dt style={{ color: 'var(--text-muted)', fontSize: '0.72rem' }}>Purpose</dt>
                <dd style={{ margin: 0, fontFamily: 'var(--font-mono)' }}>{decision.purpose}</dd>
              </div>
              <div style={{ minWidth: 0 }}>
                <dt style={{ color: 'var(--text-muted)', fontSize: '0.72rem' }}>State Hash</dt>
                <dd
                  style={{
                    margin: 0,
                    fontFamily: 'var(--font-mono)',
                    overflowWrap: 'anywhere',
                    wordBreak: 'break-all',
                    fontSize: '0.74rem',
                  }}
                >
                  {decision.stateHash ?? 'N/A'}
                </dd>
              </div>
              <div>
                <dt style={{ color: 'var(--text-muted)', fontSize: '0.72rem' }}>Tier Ladder</dt>
                <dd style={{ margin: 0, fontFamily: 'var(--font-mono)' }}>{tierLadder}</dd>
              </div>
              <div>
                <dt style={{ color: 'var(--text-muted)', fontSize: '0.72rem' }}>Latency</dt>
                <dd style={{ margin: 0, fontFamily: 'var(--font-mono)' }}>
                  {String(decision.latencyMs)} ms
                </dd>
              </div>
              <div>
                <dt style={{ color: 'var(--text-muted)', fontSize: '0.72rem' }}>Usage</dt>
                <dd style={{ margin: 0, fontFamily: 'var(--font-mono)' }}>
                  {decision.usage
                    ? `${String(decision.usage.inputTokens ?? 0)} tok / ${String(decision.usage.neurons ?? 0)} neurons`
                    : '0 tok / 0 neurons'}
                </dd>
              </div>
            </dl>

            {decision.lowConfidence.length > 0 ? (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.5rem',
                  padding: '0.5rem 0.65rem',
                  background: 'var(--status-warn-bg)',
                  border: '1px solid var(--status-warn)',
                  borderRadius: 'var(--radius-sm)',
                  fontSize: '0.8rem',
                  flexWrap: 'wrap',
                }}
              >
                <IconAlert size={15} />
                <strong>Low Confidence Flags:</strong>
                {decision.lowConfidence.map((qId) => (
                  <span key={qId} className="badge badge-warn">
                    {qId}
                  </span>
                ))}
              </div>
            ) : null}

            <section aria-label="Question answers">
              <h3
                style={{
                  margin: '0 0 0.45rem',
                  fontSize: '0.84rem',
                  color: 'var(--text-secondary)',
                }}
              >
                Per-Question Probabilities
              </h3>
              {answerEntries.length === 0 ? (
                <p style={{ margin: 0, color: 'var(--text-muted)', fontSize: '0.8rem' }}>
                  No question answers recorded.
                </p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                  {answerEntries.map(([questionId, answer]) => {
                    const isLow = decision.lowConfidence.includes(questionId);
                    return (
                      <div
                        key={questionId}
                        style={{
                          padding: '0.55rem',
                          background: 'var(--bg-elevated)',
                          border: `1px solid ${isLow ? 'var(--status-warn)' : 'var(--border-subtle)'}`,
                          borderRadius: 'var(--radius-sm)',
                        }}
                      >
                        <div
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            marginBlockEnd: '0.35rem',
                          }}
                        >
                          <span
                            style={{
                              fontFamily: 'var(--font-mono)',
                              fontWeight: 700,
                              fontSize: '0.8rem',
                            }}
                          >
                            {questionId}
                          </span>
                          {isLow ? <span className="badge badge-warn">lowConfidence</span> : null}
                        </div>
                        {renderAnswerDetails(answer)}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {rulesBaselineEntries.length > 0 ? (
              <section aria-label="Rules baseline comparison">
                <h3
                  style={{
                    margin: '0 0 0.45rem',
                    fontSize: '0.84rem',
                    color: 'var(--text-secondary)',
                  }}
                >
                  Rules Baseline Comparison
                </h3>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                  {rulesBaselineEntries.map(([questionId, answer]) => (
                    <div
                      key={questionId}
                      style={{
                        padding: '0.55rem',
                        background: 'var(--bg-inset)',
                        border: '1px solid var(--border-subtle)',
                        borderRadius: 'var(--radius-sm)',
                      }}
                    >
                      <div
                        style={{
                          fontFamily: 'var(--font-mono)',
                          fontWeight: 700,
                          fontSize: '0.8rem',
                          marginBlockEnd: '0.3rem',
                        }}
                      >
                        {questionId} (rules)
                      </div>
                      {renderAnswerDetails(answer)}
                    </div>
                  ))}
                </div>
              </section>
            ) : null}
          </>
        )}
      </div>
    </dialog>
  );
}
