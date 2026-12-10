import { haversineM } from '../geo/distance.js';
import type {
  Camp,
  Depot,
  PurchaseOrderLine,
  ReliefRequest,
  SupplyItem,
  SupplyItems,
  SupplyStock,
} from '../schemas/domain.js';

export const SUPPLY_ITEMS: readonly SupplyItem[] = [
  'water_l',
  'food_kits',
  'med_kits',
  'generators',
];

export type HazardExposure = 'none' | 'low' | 'high';

export interface FulfillmentCandidate {
  id: 'plan_a' | 'plan_b' | 'plan_c';
  depots: string[];
  lines: PurchaseOrderLine[];
  shortfall: SupplyItems;
  etaMin: number;
  fillPct: number;
  hazardExposure: HazardExposure;
}

export interface FulfillmentResult {
  candidates: FulfillmentCandidate[];
  backordered: boolean;
}

/**
 * Returns unreserved, available stock at a depot.
 */
export function availableStock(depot: Depot): SupplyStock {
  const res = depot.reserved ?? {};
  return {
    water_l: Math.max(0, depot.stock.water_l - (res.water_l ?? 0)),
    food_kits: Math.max(0, depot.stock.food_kits - (res.food_kits ?? 0)),
    med_kits: Math.max(0, depot.stock.med_kits - (res.med_kits ?? 0)),
    generators: Math.max(0, depot.stock.generators - (res.generators ?? 0)),
  };
}

/**
 * Reserves requested quantities on a depot (immutable). Returns false if any requested item exceeds available stock.
 */
export function reserveStock(depot: Depot, items: SupplyItems): { ok: boolean; depot: Depot } {
  const avail = availableStock(depot);
  for (const key of SUPPLY_ITEMS) {
    const qty = items[key] ?? 0;
    if (!Number.isFinite(qty) || qty < 0 || qty > avail[key]) {
      return { ok: false, depot };
    }
  }

  const nextReserved: SupplyItems = { ...(depot.reserved ?? {}) };
  for (const key of SUPPLY_ITEMS) {
    const qty = items[key] ?? 0;
    if (qty > 0) {
      nextReserved[key] = (nextReserved[key] ?? 0) + qty;
    }
  }

  return {
    ok: true,
    depot: {
      ...depot,
      reserved: nextReserved,
    },
  };
}

/**
 * Releases previously reserved stock back to available inventory (immutable).
 */
export function releaseStock(depot: Depot, items: SupplyItems): Depot {
  const prevReserved = depot.reserved ?? {};
  const nextReserved: SupplyItems = {};
  for (const key of SUPPLY_ITEMS) {
    const rawQty = items[key] ?? 0;
    const qty = Number.isFinite(rawQty) && rawQty > 0 ? rawQty : 0;
    const current = prevReserved[key] ?? 0;
    const updated = Math.max(0, current - qty);
    if (updated > 0) {
      nextReserved[key] = updated;
    }
  }
  return {
    ...depot,
    reserved: nextReserved,
  };
}

/**
 * Commits reserved stock on dispatch/delivery by deducting from both `stock` and `reserved` (immutable).
 */
export function commitStock(depot: Depot, items: SupplyItems): Depot {
  const nextStock: SupplyStock = { ...depot.stock };
  const prevReserved = depot.reserved ?? {};
  const nextReserved: SupplyItems = {};

  for (const key of SUPPLY_ITEMS) {
    const rawQty = items[key] ?? 0;
    const qty = Number.isFinite(rawQty) && rawQty > 0 ? rawQty : 0;
    if (qty > 0) {
      nextStock[key] = Math.max(0, nextStock[key] - qty);
    }
    const updatedRes = Math.max(0, (prevReserved[key] ?? 0) - qty);
    if (updatedRes > 0) {
      nextReserved[key] = updatedRes;
    }
  }

  return {
    ...depot,
    stock: nextStock,
    reserved: nextReserved,
  };
}

function allocateAcrossDepots(
  request: ReliefRequest,
  orderedDepots: readonly Depot[],
  camp: Camp,
  exposureFn?: (depotId: string, campId: string) => HazardExposure,
): Omit<FulfillmentCandidate, 'id'> {
  const remaining: Record<SupplyItem, number> = {
    water_l: request.items.water_l ?? 0,
    food_kits: request.items.food_kits ?? 0,
    med_kits: request.items.med_kits ?? 0,
    generators: request.items.generators ?? 0,
  };

  const totalRequested =
    remaining.water_l + remaining.food_kits + remaining.med_kits + remaining.generators;

  const lines: PurchaseOrderLine[] = [];
  const usedDepots = new Set<string>();
  let maxEtaMin = 0;
  let worstExposure: HazardExposure = 'none';

  for (const depot of orderedDepots) {
    const avail = availableStock(depot);
    let depotUsed = false;

    for (const item of SUPPLY_ITEMS) {
      const need = remaining[item];
      if (need <= 0) continue;
      const take = Math.min(need, avail[item]);
      if (take > 0) {
        lines.push({ depotId: depot.id, item, qty: take });
        remaining[item] -= take;
        depotUsed = true;
      }
    }

    if (depotUsed) {
      usedDepots.add(depot.id);
      const distM = haversineM(depot.loc, camp.loc);
      const etaMin = Math.round((distM / (30_000 / 60)) * 10) / 10;
      if (etaMin > maxEtaMin) {
        maxEtaMin = etaMin;
      }
      if (exposureFn !== undefined) {
        const exp = exposureFn(depot.id, camp.id);
        if (exp === 'high' || (exp === 'low' && worstExposure === 'none')) {
          worstExposure = exp;
        }
      }
    }
  }

  const shortfall: SupplyItems = {};
  let totalShortfall = 0;
  for (const item of SUPPLY_ITEMS) {
    if (remaining[item] > 0) {
      shortfall[item] = remaining[item];
      totalShortfall += remaining[item];
    }
  }

  const fillPct =
    totalRequested <= 0
      ? 100
      : Math.round(((totalRequested - totalShortfall) / totalRequested) * 1000) / 10;

  return {
    depots: Array.from(usedDepots),
    lines,
    shortfall,
    etaMin: maxEtaMin,
    fillPct,
    hazardExposure: worstExposure,
  };
}

function exposureRank(exp: HazardExposure): number {
  return exp === 'none' ? 0 : exp === 'low' ? 1 : 2;
}

/**
 * Generates up to 3 feasible fulfillment candidates (`plan_a`, `plan_b`, `plan_c`) for a relief request.
 * Automatically splits orders across depots when the nearest depot has insufficient stock.
 */
export function planFulfillment(
  request: ReliefRequest,
  depots: readonly Depot[],
  camp: Camp,
  exposureFn?: (depotId: string, campId: string) => HazardExposure,
): FulfillmentResult {
  // Precompute per-depot distance, hazard exposure, and relevant stock once instead of inside sort comparators.
  const requestedItems = SUPPLY_ITEMS.filter((item) => (request.items[item] ?? 0) > 0);
  const depotMetrics = new Map<
    string,
    { distM: number; expRank: number; requestedScore: number }
  >();

  for (const d of depots) {
    const avail = availableStock(d);
    let requestedScore = 0;
    for (const item of requestedItems) {
      const need = request.items[item] ?? 0;
      if (need > 0) {
        requestedScore += Math.min(1, avail[item] / need);
      }
    }
    depotMetrics.set(d.id, {
      distM: haversineM(d.loc, camp.loc),
      expRank: exposureFn ? exposureRank(exposureFn(d.id, camp.id)) : 0,
      requestedScore,
    });
  }

  const byNearest = [...depots].sort(
    (a, b) => (depotMetrics.get(a.id)?.distM ?? 0) - (depotMetrics.get(b.id)?.distM ?? 0),
  );

  const bySafest = [...depots].sort((a, b) => {
    const mA = depotMetrics.get(a.id);
    const mB = depotMetrics.get(b.id);
    const expDiff = (mA?.expRank ?? 0) - (mB?.expRank ?? 0);
    if (expDiff !== 0) return expDiff;
    return (mA?.distM ?? 0) - (mB?.distM ?? 0);
  });

  const byLargestStock = [...depots].sort((a, b) => {
    const mA = depotMetrics.get(a.id);
    const mB = depotMetrics.get(b.id);
    const scoreDiff = (mB?.requestedScore ?? 0) - (mA?.requestedScore ?? 0);
    if (scoreDiff !== 0) return scoreDiff;
    return (mA?.distM ?? 0) - (mB?.distM ?? 0);
  });

  const planA = allocateAcrossDepots(request, byNearest, camp, exposureFn);
  const planB = allocateAcrossDepots(request, bySafest, camp, exposureFn);
  const planC = allocateAcrossDepots(request, byLargestStock, camp, exposureFn);

  const candidates: FulfillmentCandidate[] = [];
  const seenSignatures = new Set<string>();

  const rawPlans: Array<{
    id: 'plan_a' | 'plan_b' | 'plan_c';
    data: Omit<FulfillmentCandidate, 'id'>;
  }> = [
    { id: 'plan_a', data: planA },
    { id: 'plan_b', data: planB },
    { id: 'plan_c', data: planC },
  ];

  for (const entry of rawPlans) {
    if (entry.data.lines.length === 0) continue;
    const sig = entry.data.lines.map((l) => `${l.depotId}:${l.item}:${String(l.qty)}`).join('|');
    if (seenSignatures.has(sig)) continue;
    seenSignatures.add(sig);
    const assignedId =
      candidates.length === 0 ? 'plan_a' : candidates.length === 1 ? 'plan_b' : 'plan_c';
    candidates.push({ id: assignedId, ...entry.data });
  }

  const backordered =
    candidates.length === 0 || candidates.every((c) => Object.keys(c.shortfall).length > 0);
  return { candidates, backordered };
}
