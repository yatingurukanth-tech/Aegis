import { useEffect, useRef } from 'react';
import { useSwarmStore } from '../store/useSwarmStore.js';
import type { OverrideItem } from '../types/contracts.js';
import { IconAlert, IconCheck, IconClose, IconPause, IconShield } from './Icons.js';

type OverrideResolution = 'approved' | 'rejected' | 'held';

function getStatusBadgeClass(status: OverrideItem['status']): string {
  switch (status) {
    case 'pending':
      return 'badge badge-warn';
    case 'approved':
      return 'badge badge-ok';
    case 'rejected':
      return 'badge badge-crit';
    case 'held':
      return 'badge badge-info';
  }
}

function getStatusLabel(status: OverrideItem['status']): string {
  switch (status) {
    case 'pending':
      return 'Pending';
    case 'approved':
      return 'Approved';
    case 'rejected':
      return 'Rejected';
    case 'held':
      return 'Held';
  }
}

export function OverrideDrawer() {
  const snapshot = useSwarmStore((s) => s.snapshot);
  const role = useSwarmStore((s) => s.role);
  const overrideDrawerOpen = useSwarmStore((s) => s.overrideDrawerOpen);
  const setOverrideDrawerOpen = useSwarmStore((s) => s.setOverrideDrawerOpen);
  const inspectDecision = useSwarmStore((s) => s.inspectDecision);
  const sendCommand = useSwarmStore((s) => s.sendCommand);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const drawerRef = useRef<HTMLElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!overrideDrawerOpen) {
      previousFocusRef.current?.focus();
      previousFocusRef.current = null;
      return;
    }
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeBtnRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (useSwarmStore.getState().inspectedDecisionId === null) {
          setOverrideDrawerOpen(false);
        }
        return;
      }
      if (event.key === 'Tab' && drawerRef.current) {
        const focusable = Array.from(
          drawerRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ),
        );
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (!first || !last) return;
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [overrideDrawerOpen, setOverrideDrawerOpen]);

  if (!overrideDrawerOpen) {
    return null;
  }

  const overrides = snapshot?.overrides ?? [];
  const pendingCount = overrides.filter((item) => item.status === 'pending').length;
  const isObserver = role === 'observer';

  const sortedOverrides = [...overrides].sort((a, b) => {
    const aPending = a.status === 'pending' ? 0 : 1;
    const bPending = b.status === 'pending' ? 0 : 1;
    if (aPending !== bPending) {
      return aPending - bPending;
    }
    return b.createdSim - a.createdSim;
  });

  const handleResolve = (overrideId: string, resolution: OverrideResolution) => {
    if (isObserver) return;
    void sendCommand({
      type: 'resolve_override',
      overrideId,
      resolution,
    });
  };

  return (
    <div
      role="presentation"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1200,
        display: 'flex',
        justifyContent: 'flex-end',
        backgroundColor: 'rgba(5, 8, 15, 0.72)',
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          setOverrideDrawerOpen(false);
        }
      }}
    >
      <aside
        ref={drawerRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="override-drawer-title"
        className="panel"
        style={{
          inlineSize: 'min(460px, 95vw)',
          blockSize: '100%',
          borderRadius: 0,
          borderInlineStart: '1px solid var(--border-strong)',
          boxShadow: '-12px 0 40px rgba(0, 0, 0, 0.65)',
        }}
      >
        <div className="panel-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--gap-sm)' }}>
            <IconShield size={18} />
            <h2 id="override-drawer-title" className="panel-title">
              Human Override Queue
            </h2>
            <span
              className={pendingCount > 0 ? 'badge badge-warn' : 'badge badge-ok'}
              aria-label={`${String(pendingCount)} pending overrides`}
            >
              {pendingCount} pending
            </span>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            className="btn btn-sm"
            aria-label="Close Human Override Queue"
            onClick={() => {
              setOverrideDrawerOpen(false);
            }}
          >
            <IconClose size={16} />
          </button>
        </div>

        <div
          className="panel-body"
          style={{ display: 'flex', flexDirection: 'column', gap: 'var(--gap-md)' }}
        >
          {isObserver && (
            <div
              role="status"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 'var(--gap-sm)',
                padding: '0.55rem 0.75rem',
                background: 'var(--status-info-bg)',
                border: '1px solid var(--status-info)',
                borderRadius: 'var(--radius-sm)',
                color: '#bae6fd',
                fontSize: '0.82rem',
                fontWeight: 600,
              }}
            >
              <IconAlert size={16} />
              <span>Commander role required to resolve overrides</span>
            </div>
          )}

          {sortedOverrides.length === 0 ? (
            <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '0.85rem' }}>
              No overrides in queue. Decisions below the confidence threshold will appear here for
              human review.
            </p>
          ) : (
            <ul
              style={{
                listStyle: 'none',
                margin: 0,
                padding: 0,
                display: 'flex',
                flexDirection: 'column',
                gap: 'var(--gap-md)',
              }}
            >
              {sortedOverrides.map((item) => {
                const isPending = item.status === 'pending';
                const actionsDisabled = isObserver || !isPending;
                const probEntries = item.probs
                  ? Object.entries(item.probs).sort(([, a], [, b]) => b - a)
                  : [];

                return (
                  <li
                    key={item.id}
                    style={{
                      background: 'var(--bg-elevated)',
                      border: isPending
                        ? '1px solid var(--status-warn)'
                        : '1px solid var(--border-subtle)',
                      borderRadius: 'var(--radius-md)',
                      padding: '0.75rem',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 'var(--gap-sm)',
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 'var(--gap-sm)',
                        flexWrap: 'wrap',
                      }}
                    >
                      <code
                        style={{
                          fontFamily: 'var(--font-mono)',
                          fontSize: '0.82rem',
                          fontWeight: 700,
                          color: 'var(--text-primary)',
                        }}
                      >
                        {item.questionId}
                      </code>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--gap-xs)' }}>
                        <span className="badge badge-watch">
                          Safe Default: {item.safeDefault.toUpperCase()}
                        </span>
                        <span className={getStatusBadgeClass(item.status)}>
                          {getStatusLabel(item.status)}
                        </span>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => {
                            inspectDecision(item.decisionId);
                          }}
                        >
                          Inspect Decision
                        </button>
                      </div>
                    </div>

                    <p
                      style={{
                        margin: 0,
                        fontSize: '0.83rem',
                        color: 'var(--text-secondary)',
                        lineHeight: 1.45,
                      }}
                    >
                      {item.context}
                    </p>

                    {probEntries.length > 0 && (
                      <div
                        aria-label="Clef probability distribution"
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '0.3rem',
                          padding: '0.5rem',
                          background: 'var(--bg-inset)',
                          border: '1px solid var(--border-subtle)',
                          borderRadius: 'var(--radius-sm)',
                        }}
                      >
                        <span
                          style={{
                            fontSize: '0.72rem',
                            fontWeight: 700,
                            textTransform: 'uppercase',
                            letterSpacing: '0.03em',
                            color: 'var(--text-muted)',
                          }}
                        >
                          Clef Probabilities
                        </span>
                        {probEntries.map(([label, rawProb]) => {
                          const clamped = Math.max(0, Math.min(1, rawProb));
                          const pct = Math.round(clamped * 100);
                          return (
                            <div
                              key={label}
                              style={{
                                display: 'grid',
                                gridTemplateColumns: 'minmax(64px, auto) 1fr 38px',
                                alignItems: 'center',
                                gap: '0.5rem',
                                fontSize: '0.76rem',
                                fontFamily: 'var(--font-mono)',
                              }}
                            >
                              <span style={{ color: 'var(--text-primary)' }}>{label}</span>
                              <div
                                role="progressbar"
                                aria-label={`${label} probability`}
                                aria-valuemin={0}
                                aria-valuemax={100}
                                aria-valuenow={pct}
                                style={{
                                  blockSize: '8px',
                                  background: 'var(--bg-surface)',
                                  border: '1px solid var(--border-subtle)',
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
                              <span style={{ textAlign: 'end', color: 'var(--text-secondary)' }}>
                                {pct}%
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 'var(--gap-sm)',
                        flexWrap: 'wrap',
                        paddingTop: '0.2rem',
                      }}
                    >
                      <span
                        style={{
                          fontSize: '0.74rem',
                          fontFamily: 'var(--font-mono)',
                          color: 'var(--text-muted)',
                        }}
                      >
                        t+{Math.round(item.createdSim)}s
                        {item.resolvedBy !== undefined && item.resolvedBy !== ''
                          ? ` · by ${item.resolvedBy}`
                          : ''}
                      </span>

                      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--gap-xs)' }}>
                        <button
                          type="button"
                          className="btn btn-sm btn-ok"
                          disabled={actionsDisabled}
                          aria-disabled={actionsDisabled}
                          onClick={() => {
                            handleResolve(item.id, 'approved');
                          }}
                        >
                          <IconCheck size={14} />
                          <span>Approve</span>
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-danger"
                          disabled={actionsDisabled}
                          aria-disabled={actionsDisabled}
                          onClick={() => {
                            handleResolve(item.id, 'rejected');
                          }}
                        >
                          <IconClose size={14} />
                          <span>Reject</span>
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={actionsDisabled}
                          aria-disabled={actionsDisabled}
                          onClick={() => {
                            handleResolve(item.id, 'held');
                          }}
                        >
                          <IconPause size={14} />
                          <span>Keep Hold</span>
                        </button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </aside>
    </div>
  );
}
