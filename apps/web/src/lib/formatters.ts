import type { DecisionProvider, StockInventory } from '../types/contracts.js';

/** Formats simulation elapsed seconds as `T+MM:SS`. */
export function formatSimTime(simTimeS: number): string {
  const totalSec = Math.max(0, Math.floor(simTimeS));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `T+${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/** Formats a sparse supply inventory map into a compact human-readable summary. */
export function formatItemsSummary(items: Partial<StockInventory>): string {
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

/** Maps a decision provider identifier to a semantic badge CSS class. */
export function providerBadgeClass(provider: DecisionProvider): string {
  switch (provider) {
    case 'clef-flash':
      return 'badge badge-ok';
    case 'clef':
    case 'gemini-decision-1':
      return 'badge badge-info';
    case 'rules':
      return 'badge badge-watch';
    case 'recorded':
    case 'cached':
      return 'badge';
  }
}

/** Clamps a `[0, 1]` probability value to an integer percentage `[0, 100]`. */
export function clampPct(value: number): number {
  return Math.round(Math.max(0, Math.min(1, value)) * 100);
}
