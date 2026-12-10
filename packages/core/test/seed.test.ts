import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CampSchema,
  DepotSchema,
  SEED_CAMPS,
  SEED_DEPOTS,
  SEED_FLEET,
  SEED_WEATHER_CELLS,
  SEED_ZONES,
  VehicleSchema,
  WeatherCellSchema,
  ZoneSchema,
  pointInPolygon,
} from '../src/index.js';

const HYD_BBOX = {
  minLat: 17.2,
  maxLat: 17.7,
  minLng: 78.2,
  maxLng: 78.75,
};

function inHyderabadBbox(pt: { lat: number; lng: number }): boolean {
  return (
    pt.lat >= HYD_BBOX.minLat &&
    pt.lat <= HYD_BBOX.maxLat &&
    pt.lng >= HYD_BBOX.minLng &&
    pt.lng <= HYD_BBOX.maxLng
  );
}

describe('seed data integrity', () => {
  it('validates all seed entities and keeps them inside Hyderabad bbox', () => {
    expect(SEED_ZONES).toHaveLength(12);
    expect(SEED_DEPOTS).toHaveLength(5);
    expect(SEED_CAMPS).toHaveLength(6);
    expect(SEED_FLEET).toHaveLength(6);
    expect(SEED_WEATHER_CELLS).toHaveLength(4);

    for (const z of SEED_ZONES) {
      expect(() => ZoneSchema.parse(z)).not.toThrow();
      expect(z.illustrative).toBe(true);
      expect(inHyderabadBbox(z.center)).toBe(true);
    }

    for (const d of SEED_DEPOTS) {
      expect(() => DepotSchema.parse(d)).not.toThrow();
      expect(d.illustrative).toBe(true);
      expect(inHyderabadBbox(d.loc)).toBe(true);
    }

    for (const c of SEED_CAMPS) {
      expect(() => CampSchema.parse(c)).not.toThrow();
      expect(c.illustrative).toBe(true);
      expect(inHyderabadBbox(c.loc)).toBe(true);
    }

    for (const v of SEED_FLEET) {
      expect(() => VehicleSchema.parse(v)).not.toThrow();
      expect(v.illustrative).toBe(true);
      expect(inHyderabadBbox(v.loc)).toBe(true);
    }

    for (const wc of SEED_WEATHER_CELLS) {
      expect(() => WeatherCellSchema.parse(wc)).not.toThrow();
      expect(wc.illustrative).toBe(true);
      expect(inHyderabadBbox(wc.loc)).toBe(true);
    }
  });

  it('keeps all depots and camps strictly outside all flood zone polygons', () => {
    for (const depot of SEED_DEPOTS) {
      for (const zone of SEED_ZONES) {
        expect(pointInPolygon(depot.loc, zone.polygon)).toBe(false);
      }
    }

    for (const camp of SEED_CAMPS) {
      for (const zone of SEED_ZONES) {
        expect(pointInPolygon(camp.loc, zone.polygon)).toBe(false);
      }
    }
  });

  it('configures Central depot with deliberate water shortfall and syncs data/*.json', () => {
    const central = SEED_DEPOTS.find((d) => d.id === 'dep-central-bolarum');
    expect(central).toBeDefined();
    expect(central?.stock.water_l).toBeLessThan(2000);

    const dataDir = resolve(import.meta.dirname, '../../../data');
    const zonesJson: unknown = JSON.parse(readFileSync(resolve(dataDir, 'zones.json'), 'utf8'));
    const depotsJson: unknown = JSON.parse(readFileSync(resolve(dataDir, 'depots.json'), 'utf8'));
    const campsJson: unknown = JSON.parse(readFileSync(resolve(dataDir, 'camps.json'), 'utf8'));
    const fleetJson: unknown = JSON.parse(readFileSync(resolve(dataDir, 'fleet.json'), 'utf8'));
    const cellsJson: unknown = JSON.parse(
      readFileSync(resolve(dataDir, 'weather-cells.json'), 'utf8'),
    );

    expect(zonesJson).toEqual(SEED_ZONES);
    expect(depotsJson).toEqual(SEED_DEPOTS);
    expect(campsJson).toEqual(SEED_CAMPS);
    expect(fleetJson).toEqual(SEED_FLEET);
    expect(cellsJson).toEqual(SEED_WEATHER_CELLS);
  });
});
