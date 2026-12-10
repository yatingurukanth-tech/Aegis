import type { AppMode, SimSpeed } from '../schemas/domain.js';

export interface SimClock {
  simTimeS: number;
  speed: SimSpeed;
  paused: boolean;
}

export const DEMO_SIM_MULTIPLIER = 20;

/**
 * Advances simulation clock based on real elapsed seconds.
 * Demo mode runs at 20x * speed (1 real s = 20 sim s at 1x); live mode runs at 1x real time.
 */
export function advanceClock(
  clock: SimClock,
  dtRealS: number,
  mode: AppMode,
): { clock: SimClock; dtSimS: number } {
  if (clock.paused || !Number.isFinite(dtRealS) || dtRealS <= 0) {
    return { clock, dtSimS: 0 };
  }

  const multiplier = mode === 'demo' ? DEMO_SIM_MULTIPLIER * clock.speed : 1;
  const dtSimS = dtRealS * multiplier;

  return {
    clock: {
      ...clock,
      simTimeS: clock.simTimeS + dtSimS,
    },
    dtSimS,
  };
}
