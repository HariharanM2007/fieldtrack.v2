export type RoutePoint = {
  latitude: number;
  longitude: number;
  accuracy_m: number | null;
  captured_at: string;
};

const EARTH_RADIUS_M = 6_371_008.8;

export function distanceBetween(first: RoutePoint, second: RoutePoint): number {
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const latitudeDelta = radians(second.latitude - first.latitude);
  const longitudeDelta = radians(second.longitude - first.longitude);
  const a =
    Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(radians(first.latitude)) *
      Math.cos(radians(second.latitude)) *
      Math.sin(longitudeDelta / 2) ** 2;
  const boundedA = Math.min(1, Math.max(0, a));
  return 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(boundedA), Math.sqrt(1 - boundedA));
}

export function routeDistance(points: RoutePoint[]): number {
  return points.slice(1).reduce((total, point, index) => total + distanceBetween(points[index], point), 0);
}

export function metersToKilometers(meters: number): number {
  return Number((meters / 1000).toFixed(3));
}

export function formatDistance(kilometers: number): string {
  return `${kilometers.toFixed(3)} km`;
}
