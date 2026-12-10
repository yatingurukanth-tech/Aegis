import { z } from 'zod';
import {
  type HourlyWeatherPoint,
  type RainTrend,
  type RiverDailyPoint,
  type RiverObs,
  type WeatherCell,
  type WeatherCellObs,
} from '@aegis/core';
import { CircuitBreaker, ProviderError, fetchJson } from '../infra/index.js';

export const OPENMETEO_ATTRIBUTION = 'Weather data by Open-Meteo.com' as const;
export const OPENMETEO_FORECAST_URL = 'https://api.open-meteo.com/v1/forecast' as const;
export const OPENMETEO_FLOOD_URL = 'https://flood-api.open-meteo.com/v1/flood' as const;

export const FORECAST_TTL_MS = 10 * 60 * 1000;
export const FLOOD_TTL_MS = 60 * 60 * 1000;
export const STALE_MAX_AGE_MS = 6 * 60 * 60 * 1000;
const DEFAULT_TIMEOUT_MS = 4_000;

export const DEFAULT_WEATHER_CELLS: readonly WeatherCell[] = [
  {
    id: 'north',
    name: 'Secunderabad / Bolarum',
    loc: { lat: 17.48, lng: 78.46 },
    illustrative: true,
  },
  {
    id: 'centre',
    name: 'Nampally / Abids',
    loc: { lat: 17.385, lng: 78.4867 },
    illustrative: true,
  },
  { id: 'west', name: 'HITEC / Gachibowli', loc: { lat: 17.42, lng: 78.35 }, illustrative: true },
  { id: 'east', name: 'Uppal / LB Nagar', loc: { lat: 17.4, lng: 78.56 }, illustrative: true },
];

export interface FloodStationSpec {
  readonly id: string;
  readonly loc: { readonly lat: number; readonly lng: number };
}

export const DEFAULT_FLOOD_STATIONS: readonly FloodStationSpec[] = [
  { id: 'musi-puranapul', loc: { lat: 17.369, lng: 78.47 } },
  { id: 'musi-chaderghat', loc: { lat: 17.3805, lng: 78.4985 } },
];

const OpenMeteoForecastItemSchema = z.object({
  current: z
    .object({
      time: z.string(),
      precipitation: z.number().finite().nonnegative().default(0),
      wind_speed_10m: z.number().finite().nonnegative().default(0),
      wind_gusts_10m: z.number().finite().nonnegative().optional(),
    })
    .optional(),
  hourly: z.object({
    time: z.array(z.string()),
    precipitation: z.array(z.number().finite().nonnegative().nullable()),
    precipitation_probability: z.array(z.number().finite().min(0).max(100).nullable()).optional(),
    wind_speed_10m: z.array(z.number().finite().nonnegative().nullable()).optional(),
  }),
});

const OpenMeteoForecastResponseSchema = z.union([
  OpenMeteoForecastItemSchema,
  z.array(OpenMeteoForecastItemSchema).min(1),
]);

const OpenMeteoFloodItemSchema = z.object({
  daily: z.object({
    time: z.array(z.string()),
    river_discharge: z.array(z.number().finite().nonnegative().nullable()),
  }),
});

const OpenMeteoFloodResponseSchema = z.union([
  OpenMeteoFloodItemSchema,
  z.array(OpenMeteoFloodItemSchema).min(1),
]);

export interface OpenMeteoClientOptions {
  forecastUrl?: string;
  floodUrl?: string;
  timeoutMs?: number;
  forecastTtlMs?: number;
  floodTtlMs?: number;
  staleMaxAgeMs?: number;
  fetchFn?: typeof fetch;
  now?: () => number;
  breaker?: CircuitBreaker;
}

interface CacheEntry<T> {
  value: T;
  fetchedAtMs: number;
}

function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid] ?? 0;
  }
  const a = sorted[mid - 1] ?? 0;
  const b = sorted[mid] ?? 0;
  return (a + b) / 2;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function computeRainTrend(
  currentMmH: number,
  hourlyTimes: readonly string[],
  hourlyPrecip: readonly (number | null)[],
  currentTime: string | undefined,
): { rainNext3hMm: number; rain24hMm: number; rainTrend: RainTrend } {
  const len = Math.min(hourlyTimes.length, hourlyPrecip.length);
  if (len === 0) {
    return { rainNext3hMm: 0, rain24hMm: 0, rainTrend: 'steady' };
  }

  let currentHourIdx = -1;
  if (currentTime) {
    const prefix = currentTime.slice(0, 13);
    currentHourIdx = hourlyTimes.findIndex((t) => t.startsWith(prefix));
  }
  if (currentHourIdx < 0) {
    // Default to 24h past + 48h forecast layout (index 24) when available
    currentHourIdx = len >= 30 ? 24 : 0;
  }

  let rain24hMm = 0;
  const pastStart = Math.max(0, currentHourIdx - 23);
  for (let i = pastStart; i <= currentHourIdx; i += 1) {
    rain24hMm += hourlyPrecip[i] ?? 0;
  }

  let rainNext3hMm = 0;
  const nextEnd = Math.min(len - 1, currentHourIdx + 3);
  for (let i = currentHourIdx + 1; i <= nextEnd; i += 1) {
    rainNext3hMm += hourlyPrecip[i] ?? 0;
  }

  const nextAvg = rainNext3hMm / Math.max(1, nextEnd - currentHourIdx);
  const delta = nextAvg - currentMmH;
  let rainTrend: RainTrend = 'steady';
  if (delta >= 1.5) {
    rainTrend = 'rising';
  } else if (delta <= -1.5) {
    rainTrend = 'falling';
  }

  return {
    rainNext3hMm: round1(rainNext3hMm),
    rain24hMm: round1(rain24hMm),
    rainTrend,
  };
}

export class OpenMeteoClient {
  private readonly forecastUrl: string;
  private readonly floodUrl: string;
  private readonly timeoutMs: number;
  private readonly forecastTtlMs: number;
  private readonly floodTtlMs: number;
  private readonly staleMaxAgeMs: number;
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;
  private readonly breaker: CircuitBreaker;

  private forecastCache: CacheEntry<WeatherCellObs[]> | null = null;
  private floodCache: CacheEntry<RiverObs[]> | null = null;
  private forecastInFlight: Promise<WeatherCellObs[]> | null = null;
  private floodInFlight: Promise<RiverObs[]> | null = null;

  constructor(options: OpenMeteoClientOptions = {}) {
    this.forecastUrl = options.forecastUrl ?? OPENMETEO_FORECAST_URL;
    this.floodUrl = options.floodUrl ?? OPENMETEO_FLOOD_URL;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.forecastTtlMs = options.forecastTtlMs ?? FORECAST_TTL_MS;
    this.floodTtlMs = options.floodTtlMs ?? FLOOD_TTL_MS;
    this.staleMaxAgeMs = options.staleMaxAgeMs ?? STALE_MAX_AGE_MS;
    this.fetchFn = options.fetchFn ?? fetch;
    this.now = options.now ?? (() => Date.now());
    this.breaker =
      options.breaker ??
      new CircuitBreaker({
        name: 'open-meteo',
        failureThreshold: 3,
        cooldownMs: 60_000,
        now: this.now,
      });
  }

  async getForecast(
    cells: readonly WeatherCell[] = DEFAULT_WEATHER_CELLS,
  ): Promise<WeatherCellObs[]> {
    const nowMs = this.now();
    if (this.forecastCache && nowMs - this.forecastCache.fetchedAtMs < this.forecastTtlMs) {
      return this.forecastCache.value;
    }

    if (this.forecastInFlight) {
      return this.forecastInFlight;
    }

    const promise = this.fetchForecastFresh(cells).finally(() => {
      if (this.forecastInFlight === promise) {
        this.forecastInFlight = null;
      }
    });
    this.forecastInFlight = promise;
    return promise;
  }

  async getFlood(
    stations: readonly FloodStationSpec[] = DEFAULT_FLOOD_STATIONS,
  ): Promise<RiverObs[]> {
    const nowMs = this.now();
    if (this.floodCache && nowMs - this.floodCache.fetchedAtMs < this.floodTtlMs) {
      return this.floodCache.value;
    }

    if (this.floodInFlight) {
      return this.floodInFlight;
    }

    const promise = this.fetchFloodFresh(stations).finally(() => {
      if (this.floodInFlight === promise) {
        this.floodInFlight = null;
      }
    });
    this.floodInFlight = promise;
    return promise;
  }

  clearCache(): void {
    this.forecastCache = null;
    this.floodCache = null;
  }

  private async fetchForecastFresh(cells: readonly WeatherCell[]): Promise<WeatherCellObs[]> {
    if (cells.length === 0) return [];

    const latList = cells.map((c) => c.loc.lat.toFixed(4)).join(',');
    const lngList = cells.map((c) => c.loc.lng.toFixed(4)).join(',');
    const url =
      `${this.forecastUrl}?latitude=${latList}&longitude=${lngList}` +
      '&current=precipitation,wind_speed_10m,wind_gusts_10m' +
      '&hourly=precipitation,precipitation_probability,wind_speed_10m' +
      '&past_days=1&forecast_days=2&timezone=Asia%2FKolkata';

    try {
      const res = await fetchJson(url, {
        provider: 'open-meteo',
        timeoutMs: this.timeoutMs,
        retries: 1,
        schema: OpenMeteoForecastResponseSchema,
        breaker: this.breaker,
        fetchFn: this.fetchFn,
        now: this.now,
      });

      const items = Array.isArray(res.data) ? res.data : [res.data];
      if (items.length < cells.length) {
        throw new ProviderError(
          'schema',
          'open-meteo',
          `Expected ${String(cells.length)} forecast items, got ${String(items.length)}`,
        );
      }

      const observedAt = new Date(this.now()).toISOString();
      const parsed: WeatherCellObs[] = cells.map((cell, idx) => {
        const item = items[idx];
        if (!item) {
          throw new ProviderError(
            'schema',
            'open-meteo',
            `Missing forecast item at index ${String(idx)}`,
          );
        }
        const currentRain = round1(item.current?.precipitation ?? 0);
        const windKph = round1(item.current?.wind_speed_10m ?? 0);
        const windGustsKph =
          item.current?.wind_gusts_10m !== undefined
            ? round1(item.current.wind_gusts_10m)
            : undefined;

        const { rainNext3hMm, rain24hMm, rainTrend } = computeRainTrend(
          currentRain,
          item.hourly.time,
          item.hourly.precipitation,
          item.current?.time,
        );

        const hourlyForecast: HourlyWeatherPoint[] = item.hourly.time.map((time, hIdx) => {
          const point: HourlyWeatherPoint = {
            time,
            rainMmH: round1(item.hourly.precipitation[hIdx] ?? 0),
          };
          const prob = item.hourly.precipitation_probability?.[hIdx];
          if (prob !== null && prob !== undefined) {
            point.precipProb = Math.round(prob);
          }
          const wind = item.hourly.wind_speed_10m?.[hIdx];
          if (wind !== null && wind !== undefined) {
            point.windKph = round1(wind);
          }
          return point;
        });

        return {
          cellId: cell.id,
          rainMmH: currentRain,
          rainNext3hMm,
          rain24hMm,
          windKph,
          ...(windGustsKph !== undefined ? { windGustsKph } : {}),
          rainTrend,
          observedAt: item.current?.time ?? observedAt,
          hourlyForecast,
          stale: false,
        };
      });

      this.forecastCache = { value: parsed, fetchedAtMs: this.now() };
      return parsed;
    } catch (err) {
      if (this.forecastCache && this.now() - this.forecastCache.fetchedAtMs <= this.staleMaxAgeMs) {
        return this.forecastCache.value.map((obs) => ({ ...obs, stale: true }));
      }
      throw err;
    }
  }

  private async fetchFloodFresh(stations: readonly FloodStationSpec[]): Promise<RiverObs[]> {
    if (stations.length === 0) return [];

    const latList = stations.map((s) => s.loc.lat.toFixed(4)).join(',');
    const lngList = stations.map((s) => s.loc.lng.toFixed(4)).join(',');
    const url =
      `${this.floodUrl}?latitude=${latList}&longitude=${lngList}` +
      '&daily=river_discharge&past_days=60&forecast_days=7';

    try {
      const res = await fetchJson(url, {
        provider: 'open-meteo',
        timeoutMs: this.timeoutMs,
        retries: 1,
        schema: OpenMeteoFloodResponseSchema,
        breaker: this.breaker,
        fetchFn: this.fetchFn,
        now: this.now,
      });

      const items = Array.isArray(res.data) ? res.data : [res.data];
      if (items.length < stations.length) {
        throw new ProviderError(
          'schema',
          'open-meteo',
          `Expected ${String(stations.length)} flood items, got ${String(items.length)}`,
        );
      }

      const observedAt = new Date(this.now()).toISOString();
      const parsed: RiverObs[] = stations.map((station, idx) => {
        const item = items[idx];
        if (!item) {
          throw new ProviderError(
            'schema',
            'open-meteo',
            `Missing flood item at index ${String(idx)}`,
          );
        }
        const dailySeries: RiverDailyPoint[] = [];
        const past60Values: number[] = [];
        const next7Values: number[] = [];

        const total = Math.min(item.daily.time.length, item.daily.river_discharge.length);
        const splitIdx = Math.max(0, total - 7);

        for (let i = 0; i < total; i += 1) {
          const val = item.daily.river_discharge[i] ?? 0;
          const date = item.daily.time[i];
          if (!date) continue;
          dailySeries.push({ date, dischargeM3s: round1(val) });
          if (i < splitIdx) {
            past60Values.push(val);
          } else {
            next7Values.push(val);
          }
        }

        const baselineMedian = median(past60Values.length > 0 ? past60Values : next7Values);
        const max7d = next7Values.length > 0 ? Math.max(...next7Values) : baselineMedian;
        const safeMedian = Math.max(0.1, baselineMedian);
        const dischargeRatio = round1(max7d / safeMedian);

        return {
          stationId: station.id,
          loc: station.loc,
          dischargeM3s: round1(max7d),
          baselineMedianM3s: round1(baselineMedian),
          dischargeRatio,
          dailySeries,
          observedAt,
          stale: false,
        };
      });

      this.floodCache = { value: parsed, fetchedAtMs: this.now() };
      return parsed;
    } catch (err) {
      if (this.floodCache && this.now() - this.floodCache.fetchedAtMs <= this.staleMaxAgeMs) {
        return this.floodCache.value.map((obs) => ({ ...obs, stale: true }));
      }
      throw err;
    }
  }
}
