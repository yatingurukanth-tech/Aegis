import { useEffect, useRef, useState } from 'react';
import type { LatLng, Vehicle } from '../../types/contracts.js';

interface VehicleInterpEntry {
  from: LatLng;
  to: LatLng;
  current: LatLng;
  startMs: number;
  durationMs: number;
}

function prefersReducedMotion(): boolean {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

/**
 * Smoothly interpolates vehicle GPS markers between SSE tick updates via
 * `requestAnimationFrame`, snapping immediately when `prefers-reduced-motion` is set.
 */
export function useVehicleInterpolation(
  vehicles: readonly Vehicle[] | undefined,
): Record<string, LatLng> {
  const interpRef = useRef<Map<string, VehicleInterpEntry>>(new Map());
  const lastDisplayedRef = useRef<Record<string, LatLng>>({});
  const [displayLocs, setDisplayLocs] = useState<Record<string, LatLng>>({});

  useEffect(() => {
    const list = vehicles ?? [];
    if (list.length === 0) {
      interpRef.current.clear();
      if (Object.keys(lastDisplayedRef.current).length > 0) {
        lastDisplayedRef.current = {};
        setDisplayLocs({});
      }
      return;
    }

    if (prefersReducedMotion()) {
      const snapped: Record<string, LatLng> = {};
      for (const v of list) {
        snapped[v.id] = v.loc;
        interpRef.current.set(v.id, {
          from: v.loc,
          to: v.loc,
          current: v.loc,
          startMs: 0,
          durationMs: 0,
        });
      }
      setDisplayLocs(snapped);
      return;
    }

    const now = performance.now();
    let needsAnimation = false;
    const activeIds = new Set<string>();

    for (const v of list) {
      activeIds.add(v.id);
      const prev = interpRef.current.get(v.id);
      if (!prev) {
        interpRef.current.set(v.id, {
          from: v.loc,
          to: v.loc,
          current: v.loc,
          startMs: now,
          durationMs: 0,
        });
      } else if (prev.to.lat !== v.loc.lat || prev.to.lng !== v.loc.lng) {
        interpRef.current.set(v.id, {
          from: prev.current,
          to: v.loc,
          current: prev.current,
          startMs: now,
          durationMs: 450,
        });
        needsAnimation = true;
      } else if (prev.durationMs > 0 && now - prev.startMs < prev.durationMs) {
        needsAnimation = true;
      }
    }

    for (const id of interpRef.current.keys()) {
      if (!activeIds.has(id)) {
        interpRef.current.delete(id);
      }
    }

    if (!needsAnimation) {
      let changed = false;
      const next: Record<string, LatLng> = {};
      for (const v of list) {
        const entry = interpRef.current.get(v.id);
        const loc = entry ? entry.current : v.loc;
        next[v.id] = loc;
        const prevDisplayed = lastDisplayedRef.current[v.id];
        if (!prevDisplayed || prevDisplayed.lat !== loc.lat || prevDisplayed.lng !== loc.lng) {
          changed = true;
        }
      }
      if (changed || Object.keys(lastDisplayedRef.current).length !== list.length) {
        lastDisplayedRef.current = next;
        setDisplayLocs(next);
      }
      return;
    }

    let rafId = 0;
    const step = (frameTime: number): void => {
      let stillMoving = false;
      const next: Record<string, LatLng> = {};

      for (const [id, entry] of interpRef.current.entries()) {
        if (entry.durationMs <= 0) {
          next[id] = entry.to;
          continue;
        }
        const rawT = (frameTime - entry.startMs) / entry.durationMs;
        const t = Math.min(1, Math.max(0, rawT));
        const current = {
          lat: entry.from.lat + (entry.to.lat - entry.from.lat) * t,
          lng: entry.from.lng + (entry.to.lng - entry.from.lng) * t,
        };
        entry.current = current;
        next[id] = current;
        if (t < 1) {
          stillMoving = true;
        } else {
          entry.durationMs = 0;
        }
      }

      lastDisplayedRef.current = next;
      setDisplayLocs(next);
      if (stillMoving) {
        rafId = requestAnimationFrame(step);
      }
    };

    rafId = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(rafId);
    };
  }, [vehicles]);

  return displayLocs;
}
