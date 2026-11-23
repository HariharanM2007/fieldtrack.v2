import { useMemo } from 'react';
import { Circle, Path, Rect, Svg, Text as SvgText } from 'react-native-svg';

import type { RoutePoint } from '@/lib/route';
import type { OfflineMapData } from '@/lib/offlineMap';

const EARTH_RADIUS_M = 6_378_137;
const COORDINATE_SCALE = 100_000;
const MAP_HEIGHT = 160;
const COLORS = {
  background: '#f4f3ef',
  park: '#dce9d5',
  water: '#c9e0eb',
  minorOutline: '#d7d4ce',
  minor: '#ffffff',
  majorOutline: '#d9c9b0',
  major: '#f5d894',
  route: '#db5b37',
  start: '#21834a',
  end: '#bd3434',
};

type Props = {
  map: OfflineMapData;
  points: RoutePoint[];
  width: number;
};

type ProjectedPoint = { x: number; y: number };

export function OfflineRouteMap({ map, points, width }: Props) {
  const height = MAP_HEIGHT;
  const projection = useMemo(() => createProjection(points, width, height), [points, width, height]);
  const paths = useMemo(() => createMapPaths(map, projection), [map, projection]);
  const route = points.map((point) => projection.project(point.latitude, point.longitude));
  const routePath = route.map((point, index) => `${index ? 'L' : 'M'}${point.x},${point.y}`).join(' ');
  const scale = projection.spanX / width;
  const attributionX = projection.center.x + projection.spanX / 2 - 5 * scale;
  const attributionY = projection.center.y + projection.spanY / 2 - 5 * scale;

  return (
    <Svg width={width} height={height} viewBox={`${projection.minX} ${projection.minY} ${projection.spanX} ${projection.spanY}`}>
      <Rect x={projection.minX} y={projection.minY} width={projection.spanX} height={projection.spanY} fill={COLORS.background} />
      <Path d={paths.waterAreas} fill={COLORS.water} stroke="none" />
      <Path d={paths.parkAreas} fill={COLORS.park} stroke="none" />
      <Path d={paths.waterwayPath} fill="none" stroke={COLORS.water} strokeWidth={3.5 * scale} strokeLinecap="round" />
      <Path d={paths.minorOutlinePath} fill="none" stroke={COLORS.minorOutline} strokeWidth={3.4 * scale} strokeLinecap="round" strokeLinejoin="round" />
      <Path d={paths.minorPath} fill="none" stroke={COLORS.minor} strokeWidth={2.2 * scale} strokeLinecap="round" strokeLinejoin="round" />
      <Path d={paths.majorOutlinePath} fill="none" stroke={COLORS.majorOutline} strokeWidth={6 * scale} strokeLinecap="round" strokeLinejoin="round" />
      <Path d={paths.majorPath} fill="none" stroke={COLORS.major} strokeWidth={3.5 * scale} strokeLinecap="round" strokeLinejoin="round" />
      {paths.labels.map((label, index) => (
        <SvgText
          key={`${label.name}-${index}`}
          x={label.x}
          y={label.y}
          textAnchor="middle"
          fontSize={9 * scale}
          stroke="#fff"
          strokeWidth={2 * scale}
          fill="#6a5a3c"
        >
          {label.name}
        </SvgText>
      ))}
      <Path d={routePath} fill="none" stroke={COLORS.route} strokeWidth={4 * scale} strokeLinecap="round" strokeLinejoin="round" />
      <Circle cx={route[0].x} cy={route[0].y} r={6 * scale} fill={COLORS.start} stroke="#fff" strokeWidth={2 * scale} />
      <Circle cx={route[route.length - 1].x} cy={route[route.length - 1].y} r={6 * scale} fill={COLORS.end} stroke="#fff" strokeWidth={2 * scale} />
      <Rect
        x={attributionX - 116 * scale}
        y={attributionY - 13 * scale}
        width={121 * scale}
        height={17 * scale}
        rx={2 * scale}
        fill="#ffffff"
        opacity={0.88}
      />
      <SvgText x={attributionX} y={attributionY} textAnchor="end" fontSize={9 * scale} fill="#444">
        © OpenStreetMap contributors
      </SvgText>
    </Svg>
  );
}

function createProjection(points: RoutePoint[], width: number, height: number) {
  const projectedRoute = points.map((point) => project(point.latitude, point.longitude));
  const routeMinX = Math.min(...projectedRoute.map((point) => point.x));
  const routeMaxX = Math.max(...projectedRoute.map((point) => point.x));
  const routeMinY = Math.min(...projectedRoute.map((point) => point.y));
  const routeMaxY = Math.max(...projectedRoute.map((point) => point.y));
  let spanX = Math.max((routeMaxX - routeMinX) * 1.4, 500);
  let spanY = Math.max((routeMaxY - routeMinY) * 1.4, 500);
  const aspectRatio = width / height;
  if (spanX / spanY < aspectRatio) spanX = spanY * aspectRatio;
  else spanY = spanX / aspectRatio;

  const center = {
    x: (routeMinX + routeMaxX) / 2,
    y: (routeMinY + routeMaxY) / 2,
  };
  const minX = center.x - spanX / 2;
  const minY = center.y - spanY / 2;
  const maxX = minX + spanX;
  const maxY = minY + spanY;
  return {
    center,
    minX,
    minY,
    maxX,
    maxY,
    spanX,
    spanY,
    project,
    intersects(feature: OfflineMapData['features'][number]) {
      const featureMin = project(feature[1] / COORDINATE_SCALE, feature[2] / COORDINATE_SCALE);
      const featureMax = project(feature[3] / COORDINATE_SCALE, feature[4] / COORDINATE_SCALE);
      return featureMax.x >= minX && featureMin.x <= maxX && featureMin.y <= maxY && featureMax.y >= minY;
    },
    isClosed(feature: OfflineMapData['features'][number]) {
      const coordinates = feature[5];
      return coordinates[0] === coordinates[coordinates.length - 2] && coordinates[1] === coordinates[coordinates.length - 1];
    },
  };
}

function createMapPaths(map: OfflineMapData, projection: ReturnType<typeof createProjection>) {
  const waterAreas: string[] = [];
  const parkAreas: string[] = [];
  const waterway: string[] = [];
  const minor: string[] = [];
  const major: string[] = [];
  const labels: { name: string; x: number; y: number }[] = [];
  const seenLabels = new Set<string>();

  for (const feature of map.features) {
    if (!projection.intersects(feature)) continue;
    const [kind, , , , , coordinates, name] = feature;
    const commands: string[] = [];
    for (let index = 0; index < coordinates.length; index += 2) {
      const point = projection.project(coordinates[index] / COORDINATE_SCALE, coordinates[index + 1] / COORDINATE_SCALE);
      commands.push(`${index ? 'L' : 'M'}${point.x},${point.y}`);
    }
    if (kind === 6 && projection.isClosed(feature)) {
      waterAreas.push(`${commands.join(' ')} Z`);
    } else if (kind === 7 && projection.isClosed(feature)) {
      parkAreas.push(`${commands.join(' ')} Z`);
    } else if (kind === 5) {
      waterway.push(commands.join(' '));
    } else if (kind === 6 || kind === 7) {
      continue;
    } else if (kind === 0 || kind === 1 || kind === 2) {
      major.push(commands.join(' '));
      if (name && !seenLabels.has(name)) {
        const middle = Math.floor(coordinates.length / 4) * 2;
        const labelPoint = projection.project(
          coordinates[middle] / COORDINATE_SCALE,
          coordinates[middle + 1] / COORDINATE_SCALE,
        );
        if (labelPoint.x >= projection.minX && labelPoint.x <= projection.maxX && labelPoint.y >= projection.minY && labelPoint.y <= projection.maxY) {
          seenLabels.add(name);
          labels.push({ name, x: labelPoint.x, y: labelPoint.y });
        }
      }
    } else {
      minor.push(commands.join(' '));
    }
  }

  return {
    waterAreas: waterAreas.join(' '),
    parkAreas: parkAreas.join(' '),
    waterwayPath: waterway.join(' '),
    minorOutlinePath: minor.join(' '),
    minorPath: minor.join(' '),
    majorOutlinePath: major.join(' '),
    majorPath: major.join(' '),
    labels,
  };
}

function project(latitude: number, longitude: number): ProjectedPoint {
  const latitudeRadians = (latitude * Math.PI) / 180;
  return {
    x: (EARTH_RADIUS_M * longitude * Math.PI) / 180,
    y: -EARTH_RADIUS_M * Math.log(Math.tan(Math.PI / 4 + latitudeRadians / 2)),
  };
}
