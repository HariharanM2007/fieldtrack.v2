import { decode } from 'base64-arraybuffer';
import { Asset } from 'expo-asset';
import * as FileSystem from 'expo-file-system/legacy';
import { strFromU8, unzipSync } from 'fflate';

const COORDINATE_SCALE = 100_000;

type MapBounds = [number, number, number, number];
type MapRegion = {
  id: string;
  bounds: MapBounds;
  assetModule: number;
};

const MAP_REGIONS: MapRegion[] = [
  {
    id: 'coimbatore',
    bounds: [1_086_000, 7_676_000, 1_118_000, 7_716_000],
    assetModule: require('../../assets/maps/coimbatore-area-roads.zip'),
  },
  {
    id: 'tiruppur',
    bounds: [1_023_033, 7_704_061, 1_135_259, 7_789_276],
    assetModule: require('../../assets/maps/tiruppur-roads.zip'),
  },
  {
    id: 'erode',
    bounds: [1_102_274, 7_683_363, 1_195_458, 7_793_305],
    assetModule: require('../../assets/maps/erode-roads.zip'),
  },
  {
    id: 'salem',
    bounds: [1_131_540, 7_764_626, 1_197_838, 7_884_309],
    assetModule: require('../../assets/maps/salem-roads.zip'),
  },
];

export type OfflineMapFeature = [
  kind: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7,
  minLatitude: number,
  minLongitude: number,
  maxLatitude: number,
  maxLongitude: number,
  coordinates: number[],
  name: string | null,
];

export type OfflineMapData = {
  bounds: MapBounds[];
  features: OfflineMapFeature[];
};

type PackedMapData = {
  bounds: MapBounds;
  features: OfflineMapFeature[];
};

const regionPromises = new Map<string, Promise<PackedMapData>>();

export async function loadOfflineMap(
  points: { latitude: number; longitude: number }[],
): Promise<OfflineMapData> {
  const containingRegion = MAP_REGIONS.find((region) => points.every((point) => isWithin(point, region.bounds)));
  const regions = containingRegion
    ? [containingRegion]
    : MAP_REGIONS.filter((region) => points.some((point) => isWithin(point, region.bounds)));

  if (!points.every((point) => regions.some((region) => isWithin(point, region.bounds)))) {
    throw new Error(`The offline street map covers ${offlineMapRegionName} only.`);
  }

  const maps = await Promise.all(regions.map(loadRegion));
  return {
    bounds: maps.map((map) => map.bounds),
    features: maps.flatMap((map) => map.features),
  };
}

export function routeWithinOfflineMap(points: { latitude: number; longitude: number }[], map: OfflineMapData) {
  return points.every(
    (point) => map.bounds.some((bounds) => isWithin(point, bounds)),
  );
}

export const offlineMapRegionName =
  'Coimbatore, Tiruppur, Erode, Salem and surrounding areas, Tamil Nadu';

function isWithin(point: { latitude: number; longitude: number }, bounds: MapBounds) {
  const [minLatitude, minLongitude, maxLatitude, maxLongitude] = bounds.map(
    (coordinate) => coordinate / COORDINATE_SCALE,
  );
  return (
    point.latitude >= minLatitude &&
    point.latitude <= maxLatitude &&
    point.longitude >= minLongitude &&
    point.longitude <= maxLongitude
  );
}

function loadRegion(region: MapRegion): Promise<PackedMapData> {
  let promise = regionPromises.get(region.id);
  if (!promise) {
    promise = readRegion(region).catch((error: unknown) => {
      regionPromises.delete(region.id);
      throw error;
    });
    regionPromises.set(region.id, promise);
  }
  return promise;
}

async function readRegion(region: MapRegion): Promise<PackedMapData> {
  const [asset] = await Asset.loadAsync(region.assetModule);
  if (!asset.localUri) throw new Error('The offline street map could not be loaded from the app bundle.');

  const encoded = await FileSystem.readAsStringAsync(asset.localUri, {
    encoding: FileSystem.EncodingType.Base64,
  });
  const archive = unzipSync(new Uint8Array(decode(encoded)));
  const mapFile = archive['roads.json'];
  if (!mapFile) throw new Error(`The offline street map data is incomplete for ${region.id}.`);

  const parsed: unknown = JSON.parse(strFromU8(mapFile));
  if (!isPackedMapData(parsed)) throw new Error(`The offline street map data is invalid for ${region.id}.`);
  if (!parsed.bounds.every((coordinate, index) => coordinate === region.bounds[index])) {
    throw new Error(`The offline street map coverage is inconsistent for ${region.id}.`);
  }
  return parsed;
}

function isPackedMapData(value: unknown): value is PackedMapData {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as { bounds?: unknown; features?: unknown };
  if (
    !Array.isArray(candidate.bounds) ||
    candidate.bounds.length !== 4 ||
    !candidate.bounds.every((coordinate) => Number.isInteger(coordinate)) ||
    !Array.isArray(candidate.features)
  ) {
    return false;
  }
  return candidate.features.every(isOfflineMapFeature);
}

function isOfflineMapFeature(value: unknown): value is OfflineMapFeature {
  if (!Array.isArray(value) || value.length !== 7) return false;
  return (
    Number.isInteger(value[0]) &&
    value[0] >= 0 &&
    value[0] <= 7 &&
    [1, 2, 3, 4].every((index) => Number.isInteger(value[index])) &&
    Array.isArray(value[5]) &&
    value[5].length >= 4 &&
    value[5].length % 2 === 0 &&
    value[5].every((coordinate: unknown) => Number.isInteger(coordinate)) &&
    (typeof value[6] === 'string' || value[6] === null)
  );
}
