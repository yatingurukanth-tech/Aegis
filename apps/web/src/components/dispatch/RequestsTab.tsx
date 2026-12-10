import { useState, type SyntheticEvent } from 'react';
import { formatItemsSummary } from '../../lib/formatters.js';
import { useSwarmStore } from '../../store/useSwarmStore.js';
import type {
  Camp,
  ReliefRequest,
  RequestPriority,
  SessionCommand,
  StockInventory,
} from '../../types/contracts.js';
import { IconAlert } from '../Icons.js';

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

export interface RequestsTabProps {
  baseId: string;
  panelId: string;
  tabId: string;
  camps: readonly Camp[];
  requests: readonly ReliefRequest[];
  onSendCommand: (cmd: SessionCommand) => Promise<void>;
}

export function RequestsTab({
  baseId,
  panelId,
  tabId,
  camps,
  requests,
  onSendCommand,
}: RequestsTabProps) {
  const [selectedCampId, setSelectedCampId] = useState<string>('');
  const [priority, setPriority] = useState<RequestPriority>('high');
  const [waterL, setWaterL] = useState<number>(2000);
  const [foodKits, setFoodKits] = useState<number>(100);
  const [medKits, setMedKits] = useState<number>(40);
  const [generators, setGenerators] = useState<number>(1);
  const [note, setNote] = useState<string>('');
  const [formFeedback, setFormFeedback] = useState<string | null>(null);

  const effectiveCampId =
    selectedCampId && camps.some((c) => c.id === selectedCampId)
      ? selectedCampId
      : (camps[0]?.id ?? '');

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
    void onSendCommand({
      type: 'create_request',
      campId: effectiveCampId,
      priority,
      items,
      ...(trimmedNote.length > 0 ? { note: trimmedNote } : {}),
    }).then(() => {
      const err = useSwarmStore.getState().lastError;
      if (err) {
        setFormFeedback(err);
      } else {
        setNote('');
        setFormFeedback(`Submitted ${priority} relief request for ${effectiveCampId}.`);
      }
    });
  };

  return (
    <div
      id={panelId}
      role="tabpanel"
      aria-labelledby={tabId}
      style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}
    >
      <form
        onSubmit={handleCreateRequest}
        aria-label="Create Relief Request"
        className="subpanel-card"
        style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}
      >
        <h3 style={{ margin: 0, fontSize: '0.85rem' }}>Create Relief Request</h3>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
            gap: '0.5rem',
          }}
        >
          <div className="form-field">
            <label htmlFor={`${baseId}-camp`}>Camp</label>
            <select
              id={`${baseId}-camp`}
              className="field-control"
              value={effectiveCampId}
              onChange={(e) => {
                setSelectedCampId(e.target.value);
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

          <div className="form-field">
            <label htmlFor={`${baseId}-priority`}>Priority</label>
            <select
              id={`${baseId}-priority`}
              className="field-control"
              value={priority}
              onChange={(e) => {
                setPriority(e.target.value as RequestPriority);
              }}
            >
              <option value="low">low</option>
              <option value="normal">normal</option>
              <option value="high">high</option>
              <option value="critical">critical</option>
            </select>
          </div>

          <div className="form-field">
            <label htmlFor={`${baseId}-water`}>Water (L)</label>
            <input
              id={`${baseId}-water`}
              className="field-control"
              type="number"
              min={0}
              step={100}
              value={waterL}
              onChange={(e) => {
                setWaterL(Math.max(0, Number(e.target.value) || 0));
              }}
            />
          </div>

          <div className="form-field">
            <label htmlFor={`${baseId}-food`}>Food kits</label>
            <input
              id={`${baseId}-food`}
              className="field-control"
              type="number"
              min={0}
              step={10}
              value={foodKits}
              onChange={(e) => {
                setFoodKits(Math.max(0, Number(e.target.value) || 0));
              }}
            />
          </div>

          <div className="form-field">
            <label htmlFor={`${baseId}-med`}>Med kits</label>
            <input
              id={`${baseId}-med`}
              className="field-control"
              type="number"
              min={0}
              step={5}
              value={medKits}
              onChange={(e) => {
                setMedKits(Math.max(0, Number(e.target.value) || 0));
              }}
            />
          </div>

          <div className="form-field">
            <label htmlFor={`${baseId}-gen`}>Generators</label>
            <input
              id={`${baseId}-gen`}
              className="field-control"
              type="number"
              min={0}
              step={1}
              value={generators}
              onChange={(e) => {
                setGenerators(Math.max(0, Number(e.target.value) || 0));
              }}
            />
          </div>
        </div>

        <div className="form-field">
          <label htmlFor={`${baseId}-note`}>Note</label>
          <input
            id={`${baseId}-note`}
            className="field-control"
            type="text"
            maxLength={280}
            value={note}
            placeholder="Optional field note (max 280 chars)"
            onChange={(e) => {
              setNote(e.target.value);
            }}
          />
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '0.5rem',
          }}
        >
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

      <div tabIndex={0} role="region" aria-label="Relief requests" className="table-wrapper">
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
  );
}
