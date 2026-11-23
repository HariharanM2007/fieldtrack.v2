import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { Platform } from 'react-native';

import type { RoutePoint } from '@/lib/route';

export const LOCATION_TASK_NAME = 'fieldtrack-work-route';

const ROUTE_QUEUE_PREFIX = 'fieldtrack-route-points:';

type LocationTaskPayload = { locations: Location.LocationObject[] };
type RouteTrackingMode = 'background' | 'foreground';

let foregroundSubscription: Location.LocationSubscription | null = null;
let startInFlight: Promise<RouteTrackingMode> | null = null;
let stopInFlight: Promise<void> | null = null;
let routeQueue = Promise.resolve();
let trackingWarning: string | null = null;

function routeQueueKey(userId: string) {
  return `${ROUTE_QUEUE_PREFIX}${userId}`;
}

function parseRoutePoints(raw: string | null): RoutePoint[] {
  if (!raw) return [];
  const points: unknown = JSON.parse(raw);
  if (
    !Array.isArray(points) ||
    !points.every(
      (point: unknown) =>
        typeof point === 'object' &&
        point !== null &&
        'latitude' in point &&
        typeof point.latitude === 'number' &&
        Number.isFinite(point.latitude) &&
        point.latitude >= -90 &&
        point.latitude <= 90 &&
        'longitude' in point &&
        typeof point.longitude === 'number' &&
        Number.isFinite(point.longitude) &&
        point.longitude >= -180 &&
        point.longitude <= 180 &&
        'accuracy_m' in point &&
        ((typeof point.accuracy_m === 'number' && Number.isFinite(point.accuracy_m)) || point.accuracy_m === null) &&
        'captured_at' in point &&
        typeof point.captured_at === 'string' &&
        Number.isFinite(Date.parse(point.captured_at)),
    )
  ) {
    throw new Error('Saved route data is invalid.');
  }
  return points as RoutePoint[];
}

async function getTaskUserId(): Promise<string> {
  const rawUser = await AsyncStorage.getItem('user');
  if (!rawUser) throw new Error('Cannot save a route sample without a signed-in user.');
  const savedUser: unknown = JSON.parse(rawUser);
  if (
    typeof savedUser !== 'object' ||
    savedUser === null ||
    !('id' in savedUser) ||
    typeof savedUser.id !== 'string'
  ) {
    throw new Error('The saved user for route tracking is invalid.');
  }
  return savedUser.id;
}

function serializeRouteQueue<T>(operation: () => Promise<T>): Promise<T> {
  const result = routeQueue.then(operation);
  routeQueue = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

async function readRoutePoints(userId: string): Promise<RoutePoint[]> {
  return parseRoutePoints(await AsyncStorage.getItem(routeQueueKey(userId)));
}

export function getRoutePoints(userId: string): Promise<RoutePoint[]> {
  return serializeRouteQueue(() => readRoutePoints(userId));
}

export function clearRoutePoints(userId: string): Promise<void> {
  return serializeRouteQueue(() => AsyncStorage.removeItem(routeQueueKey(userId)));
}

export function consumeRoutePointsThrough(userId: string, capturedAt: string): Promise<void> {
  const cutoff = Date.parse(capturedAt);
  return serializeRouteQueue(async () => {
    const remaining = (await readRoutePoints(userId)).filter((point) => Date.parse(point.captured_at) > cutoff);
    if (remaining.length) {
      await AsyncStorage.setItem(routeQueueKey(userId), JSON.stringify(remaining));
    } else {
      await AsyncStorage.removeItem(routeQueueKey(userId));
    }
  });
}

function appendRoutePoints(userId: string, locations: Location.LocationObject[]): Promise<void> {
  return serializeRouteQueue(async () => {
    const current = await readRoutePoints(userId);
    const incoming = locations.map(({ coords, timestamp }) => {
      if (
        !Number.isFinite(coords.latitude) ||
        coords.latitude < -90 ||
        coords.latitude > 90 ||
        !Number.isFinite(coords.longitude) ||
        coords.longitude < -180 ||
        coords.longitude > 180 ||
        !Number.isFinite(timestamp) ||
        (coords.accuracy !== null && (!Number.isFinite(coords.accuracy) || coords.accuracy < 0))
      ) {
        throw new Error('A route update contained invalid coordinates or time.');
      }
      return {
        latitude: coords.latitude,
        longitude: coords.longitude,
        accuracy_m: coords.accuracy,
        captured_at: new Date(timestamp).toISOString(),
      };
    });
    await AsyncStorage.setItem(routeQueueKey(userId), JSON.stringify([...current, ...incoming]));
  });
}

if (Platform.OS !== 'web') {
  TaskManager.defineTask<LocationTaskPayload>(LOCATION_TASK_NAME, async ({ data, error }) => {
    if (error) throw new Error(`Route tracking failed: ${error.message}`);
    if (!data?.locations.length) return;
    await appendRoutePoints(await getTaskUserId(), data.locations);
  });
}

async function startForegroundTracking(userId: string): Promise<RouteTrackingMode> {
  if (foregroundSubscription) return 'foreground';
  foregroundSubscription = await Location.watchPositionAsync(
    {
      accuracy: Location.Accuracy.High,
      distanceInterval: 15,
      timeInterval: 15000,
    },
    (location) => {
      void appendRoutePoints(userId, [location]).catch((e: unknown) => {
        trackingWarning = 'A GPS route sample could not be saved: ' + (e as Error).message;
      });
    },
  );
  return 'foreground';
}

async function startTracking(
  userId: string,
  requestBackgroundPermission: boolean,
): Promise<RouteTrackingMode> {
  if (Platform.OS === 'web') return startForegroundTracking(userId);

  const taskManagerAvailable = await TaskManager.isAvailableAsync();
  const taskAlreadyRunning = taskManagerAvailable && (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK_NAME));
  if (taskAlreadyRunning) return 'background';

  if (taskManagerAvailable) {
    let backgroundPermission = await Location.getBackgroundPermissionsAsync();
    if (requestBackgroundPermission && !backgroundPermission.granted) {
      backgroundPermission = await Location.requestBackgroundPermissionsAsync();
    }
    if (backgroundPermission.granted) {
      try {
        await Location.startLocationUpdatesAsync(LOCATION_TASK_NAME, {
          accuracy: Location.Accuracy.High,
          distanceInterval: 15,
          timeInterval: 15000,
          activityType: Location.ActivityType.OtherNavigation,
          pausesUpdatesAutomatically: true,
          showsBackgroundLocationIndicator: true,
          foregroundService: {
            notificationTitle: 'FieldTrack is recording your work route',
            notificationBody: 'Location is recorded only during an active work session.',
            notificationColor: '#1a56db',
          },
        });
        return 'background';
      } catch (e) {
        trackingWarning =
          'Background route tracking could not start (' +
          (e as Error).message +
          '); recording while the app is open instead.';
        return startForegroundTracking(userId);
      }
    }
  }

  return startForegroundTracking(userId);
}

export function startRouteTracking(
  userId: string,
  requestBackgroundPermission = false,
): Promise<RouteTrackingMode> {
  if (startInFlight) return startInFlight;
  startInFlight = startTracking(userId, requestBackgroundPermission).finally(() => {
    startInFlight = null;
  });
  return startInFlight;
}

export async function stopRouteTracking(): Promise<void> {
  if (stopInFlight) return stopInFlight;
  stopInFlight = (async () => {
    if (Platform.OS === 'web' || foregroundSubscription) {
      foregroundSubscription?.remove();
      foregroundSubscription = null;
    }
    if (
      Platform.OS !== 'web' &&
      (await TaskManager.isAvailableAsync()) &&
      (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK_NAME))
    ) {
      await Location.stopLocationUpdatesAsync(LOCATION_TASK_NAME);
    }
    trackingWarning = null;
  })().finally(() => {
    stopInFlight = null;
  });
  return stopInFlight;
}

export function getRouteTrackingWarning(): string | null {
  return trackingWarning;
}
