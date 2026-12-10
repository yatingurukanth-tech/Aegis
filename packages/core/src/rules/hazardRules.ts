import { inflatePolygon } from '../geo/polygon.js';
import type { LatLng } from '../schemas/geo.js';
import type { DangerLevel, Zone, ZoneKind } from '../schemas/domain.js';

export interface RulesDangerInput {
  kind: ZoneKind;
  rainMmH: number;
  rain24hMm: number;
  dischargeRatio?: number | undefined;
}

/**
 * Deterministic flood danger baseline (0..4) per Project Bible §13.
 * Tunable heuristic; not an official hydrological model.
 */
export function rulesDanger(input: RulesDangerInput): DangerLevel {
  const rateLevel =
    input.rainMmH < 5
      ? 0
      : input.rainMmH < 15
        ? 1
        : input.rainMmH < 30
          ? 2
          : input.rainMmH < 50
            ? 3
            : 4;

  const rain24hLevel =
    input.rain24hMm < 64.5
      ? 0
      : input.rain24hMm < 115.6
        ? 1
        : input.rain24hMm < 204.5
          ? 2
          : 3;

  let riverLevel = 0;
  if (
    input.dischargeRatio !== undefined &&
    (input.kind === 'river' || input.kind === 'nala' || input.kind === 'lake')
  ) {
    const r = input.dischargeRatio;
    riverLevel = r < 1.5 ? 0 : r < 3 ? 1 : r < 6 ? 2 : r < 10 ? 3 : 4;
  }

  const bump =
    (input.kind === 'underpass' || input.kind === 'lowlying') && input.rainMmH >= 15
      ? 1
      : 0;

  const raw = Math.min(4, Math.max(rateLevel, rain24hLevel, riverLevel) + bump);
  return raw as DangerLevel;
}

/**
 * Deterministic closure rule: if Clef closure probability is provided, requires
 * `closureP >= 0.70` AND `rulesLevel >= 1`; otherwise `danger >= 2`.
 */
export function rulesClosure(rulesLevel: DangerLevel, closureP?: number): boolean {
  if (closureP !== undefined) {
    return closureP >= 0.7 && rulesLevel >= 1;
  }
  return rulesLevel >= 2;
}

export interface HysteresisState {
  active: boolean;
  belowStreak: number;
}

export interface HysteresisStepResult extends HysteresisState {
  changed: boolean;
}

/**
 * Applies 2-step hysteresis for hazard clearing:
 * - Activates immediately when `shouldBeActive` is true.
 * - Clears only after 2 consecutive evaluations where `shouldBeActive` is false.
 */
export function stepHysteresis(
  prev: HysteresisState,
  shouldBeActive: boolean,
): HysteresisStepResult {
  if (shouldBeActive) {
    return {
      active: true,
      belowStreak: 0,
      changed: !prev.active,
    };
  }

  if (!prev.active) {
    return {
      active: false,
      belowStreak: 0,
      changed: false,
    };
  }

  const nextStreak = prev.belowStreak + 1;
  if (nextStreak >= 2) {
    return {
      active: false,
      belowStreak: 0,
      changed: true,
    };
  }

  return {
    active: true,
    belowStreak: nextStreak,
    changed: false,
  };
}

/**
 * Returns polygon inflation buffer in meters: +200 m for level 1–2, +400 m for level 3–4.
 */
export function hazardInflationM(level: DangerLevel): number {
  if (level <= 0) return 0;
  if (level <= 2) return 200;
  return 400;
}

/**
 * Inflates a zone's base polygon by the danger-level safety buffer.
 */
export function inflateHazardPolygon(zone: Zone, level: DangerLevel): LatLng[] {
  return inflatePolygon(zone.polygon, hazardInflationM(level));
}
