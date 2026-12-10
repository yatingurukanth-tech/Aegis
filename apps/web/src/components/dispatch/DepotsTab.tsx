import type { Depot, PurchaseOrder, StockItemKey } from '../../types/contracts.js';

const STOCK_LABELS: Record<StockItemKey, string> = {
  water_l: 'Water (L)',
  food_kits: 'Food kits',
  med_kits: 'Med kits',
  generators: 'Generators',
};

export interface DepotsTabProps {
  panelId: string;
  tabId: string;
  depots: readonly Depot[];
  orders: readonly PurchaseOrder[];
}

export function DepotsTab({ panelId, tabId, depots, orders }: DepotsTabProps) {
  return (
    <div
      id={panelId}
      role="tabpanel"
      aria-labelledby={tabId}
      style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}
    >
      <div tabIndex={0} role="region" aria-label="Depot stock inventory" className="table-wrapper">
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
              depots.map((d) => {
                const fmt = (avail: number, res?: number) =>
                  res && res > 0
                    ? `${avail.toLocaleString()} (${res.toLocaleString()} res)`
                    : avail.toLocaleString();
                return (
                  <tr key={d.id}>
                    <th scope="row">{d.name}</th>
                    <td>{fmt(d.stock.water_l, d.reserved?.water_l)}</td>
                    <td>{fmt(d.stock.food_kits, d.reserved?.food_kits)}</td>
                    <td>{fmt(d.stock.med_kits, d.reserved?.med_kits)}</td>
                    <td>{fmt(d.stock.generators, d.reserved?.generators)}</td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <div tabIndex={0} role="region" aria-label="Purchase orders" className="table-wrapper">
        <table className="data-table">
          <caption>Purchase Orders ({String(orders.length)})</caption>
          <thead>
            <tr>
              <th scope="col">Order</th>
              <th scope="col">Request</th>
              <th scope="col">Split Lines</th>
              <th scope="col">Shortfall</th>
              <th scope="col">Supply Rationale</th>
            </tr>
          </thead>
          <tbody>
            {orders.length === 0 ? (
              <tr>
                <td colSpan={5}>No purchase orders issued yet.</td>
              </tr>
            ) : (
              orders.map((o) => {
                const shortfallEntries = Object.entries(o.shortfall).filter(([, qty]) => qty > 0);
                return (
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
                    <td>
                      {shortfallEntries.length === 0
                        ? 'None'
                        : shortfallEntries
                            .map(
                              ([k, v]) =>
                                `${String(v)} ${STOCK_LABELS[k as keyof typeof STOCK_LABELS]}`,
                            )
                            .join(', ')}
                    </td>
                    <td>{o.rationale}</td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
