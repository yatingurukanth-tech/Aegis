import { decodePolyline, interpolateAlong } from '../geo/polyline.js';
import type { RoutePlan, Vehicle } from '../schemas/domain.js';

export const DEFAULT_VEHICLE_SPEED_KPH = 30;

export interface AdvanceVehicleResult {
  vehicle: Vehicle;
  arrived: boolean;
}

/**
 * Advances a vehicle along its assigned route polyline by `dtSimS` simulation seconds.
 * Vehicles move at `vehicle.speedKph ?? 30` km/h.
 */
export function advanceVehicle(
  vehicle: Vehicle,
  route: RoutePlan | undefined,
  dtSimS: number,
): AdvanceVehicleResult {
  if (
    dtSimS <= 0 ||
    route === undefined ||
    (vehicle.state !== 'enroute' && vehicle.state !== 'returning')
  ) {
    return { vehicle, arrived: false };
  }

  const points = decodePolyline(route.polyline);
  if (points.length === 0) {
    return { vehicle, arrived: false };
  }

  const speedKph = vehicle.speedKph ?? DEFAULT_VEHICLE_SPEED_KPH;
  const speedMs = (speedKph * 1000) / 3600;
  const nextProgressM = vehicle.progressM + speedMs * dtSimS;
  const step = interpolateAlong(points, nextProgressM);

  if (step.done) {
    if (vehicle.state === 'returning') {
      const nextVehicle: Vehicle = {
        ...vehicle,
        loc: step.point,
        heading: step.heading,
        progressM: 0,
        state: 'idle',
        cargo: {},
      };
      delete nextVehicle.routeId;
      delete nextVehicle.orderId;
      delete nextVehicle.targetCampId;
      return { vehicle: nextVehicle, arrived: true };
    }

    return {
      vehicle: {
        ...vehicle,
        loc: step.point,
        heading: step.heading,
        progressM: step.clampedM,
        state: 'delivered',
      },
      arrived: true,
    };
  }

  return {
    vehicle: {
      ...vehicle,
      loc: step.point,
      heading: step.heading,
      progressM: step.clampedM,
    },
    arrived: false,
  };
}
