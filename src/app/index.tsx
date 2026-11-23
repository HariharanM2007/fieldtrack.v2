import * as ImagePicker from 'expo-image-picker';
import * as Location from 'expo-location';
import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useRef, useState } from 'react';
import ViewShot, { type ViewShotRef } from 'react-native-view-shot';
import {
  ActivityIndicator,
  Alert,
  BackHandler,
  Image,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Btn } from '@/components/Btn';
import { formatIndianTime, formatInterval } from '@/lib/format';
import {
  clearRoutePoints,
  consumeRoutePointsThrough,
  getRouteTrackingWarning,
  getRoutePoints,
  startRouteTracking,
  stopRouteTracking,
} from '@/lib/locationTask';
import { uploadPhoto } from '@/lib/photos';
import { formatDistance, metersToKilometers, routeDistance, type RoutePoint } from '@/lib/route';
import { useSession } from '@/lib/session';
import { supabase } from '@/lib/supabase';
import type { Action } from '@/lib/types';

const LOCATION_TIMEOUT_MS = 20000;
const MAX_COMMENT_LENGTH = 500;

// Whether a proof-of-work photo must be attached before the action can be submitted.
// Every action always lets the user add a comment and a photo; this only decides if the photo is compulsory.
const PHOTO_REQUIRED: Record<Action, boolean> = {
  Start: false,
  'Visit Complete': true,
  'End session': false,
};

type CapturedPhoto = {
  asset: ImagePicker.ImagePickerAsset;
  latitude: number;
  longitude: number;
  accuracy: number | null;
  address: string | null;
  capturedAt: string;
};

type Extra = { comment?: string; photo?: CapturedPhoto | null };

const formatAddress = (p?: Location.LocationGeocodedAddress | null) => {
  if (!p) return null;
  const parts = [p.name, p.street, p.district, p.city, p.region, p.postalCode, p.country].filter(Boolean);
  return [...new Set(parts)].join(', ') || null;
};

// getCurrentPositionAsync can wait forever indoors / with a weak GPS signal.
function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export default function Home() {
  const { user, active, setActive, ready, signIn, signOut } = useSession();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [lastMsg, setLastMsg] = useState('');
  const [formAction, setFormAction] = useState<Action | null>(null); // which action's comment/photo form is open
  const [comment, setComment] = useState('');
  const [photo, setPhoto] = useState<CapturedPhoto | null>(null);
  const [routeNotice, setRouteNotice] = useState('');
  const [photoReady, setPhotoReady] = useState(false);
  const photoShot = useRef<ViewShotRef | null>(null);
  const uploaded = useRef<{ uri: string; url: string } | null>(null); // avoids re-uploading when a save is retried
  const inFlight = useRef(false); // blocks a second tap before React re-renders the disabled state

  const resetForm = useCallback(() => {
    setFormAction(null);
    setComment('');
    setPhoto(null);
    setPhotoReady(false);
    uploaded.current = null;
  }, []);

  const getCurrentLocation = async () => {
    const perm = await Location.requestForegroundPermissionsAsync();
    if (perm.status !== 'granted') throw new Error('Location permission is required.');
    if (!(await Location.hasServicesEnabledAsync())) throw new Error('Turn on location (GPS) and try again.');
    const pos = await withTimeout(
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
      LOCATION_TIMEOUT_MS,
      'Could not get a GPS fix. Move to an open area and try again.',
    );
    return pos.coords;
  };

  const lookupAddress = async (latitude: number, longitude: number) => {
    try {
      const [place] = await Location.reverseGeocodeAsync({ latitude, longitude });
      return formatAddress(place);
    } catch {
      // The exact coordinates are still stamped and saved when reverse geocoding is unavailable.
      return null;
    }
  };

  useEffect(() => {
    if (!user) return;
    if (!active) {
      let cancelled = false;
      void stopRouteTracking()
        .then(() => {
          if (!cancelled) setRouteNotice('');
        })
        .catch((e: unknown) => {
          if (!cancelled) setRouteNotice('Route tracking could not be stopped: ' + (e as Error).message);
        });
      return () => {
        cancelled = true;
      };
    }
    let cancelled = false;
    void startRouteTracking(user.id)
      .then((mode) => {
        if (!cancelled) {
          setRouteNotice(
            mode === 'background'
              ? getRouteTrackingWarning() || ''
              : 'Route tracking is foreground-only. Use an installed app build and allow background location for uninterrupted route proof.',
          );
        }
      })
      .catch((e: unknown) => {
        if (!cancelled) setRouteNotice('Route tracking is unavailable: ' + (e as Error).message);
      });
    return () => {
      cancelled = true;
    };
  }, [user, active]);

  // Android back button closes the form instead of leaving the app.
  useEffect(() => {
    if (!formAction) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!inFlight.current) resetForm();
      return true;
    });
    return () => sub.remove();
  }, [formAction, resetForm]);

  const run = async (task: () => Promise<void>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      await task();
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  const signUp = () =>
    run(async () => {
      const username = name.trim();
      if (!username) return Alert.alert('Enter a username');
      const { data, error } = await supabase.from('users').insert({ username }).select().single();
      if (error) {
        const taken = error.code === '23505';
        return Alert.alert(
          taken ? 'Username already taken' : 'Error',
          taken ? 'Pick a different username (case matters).' : error.message,
        );
      }
      try {
        await signIn({ id: data.id, username: data.username });
      } catch (e) {
        Alert.alert('Account created', 'But we could not open it: ' + (e as Error).message + '\nTry Sign in.');
      }
    });

  const signInUser = () =>
    run(async () => {
      const username = name.trim();
      if (!username) return Alert.alert('Enter a username');
      const { data, error } = await supabase
        .from('users')
        .select('id, username')
        .eq('username', username)
        .maybeSingle();
      if (error) return Alert.alert('Error', error.message);
      if (!data) {
        return Alert.alert('User not found', 'Check the spelling and capitalisation, or create an account.');
      }
      try {
        await signIn(data);
      } catch (e) {
        Alert.alert('Error', (e as Error).message);
      }
    });

  const logOut = async () => {
    try {
      await signOut();
      setName('');
      setLastMsg('');
      setRouteNotice('');
      resetForm();
    } catch (e) {
      Alert.alert('Could not sign out', (e as Error).message);
    }
  };

  const takePhoto = async () => {
    try {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) return Alert.alert('Camera permission needed', 'Allow camera access to attach a proof-of-work photo.');
      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: ['images'],
        quality: 0.4, // keeps uploads small (a few hundred KB) on mobile data
      });
      const asset = !result.canceled ? result.assets[0] : null;
      if (asset) {
        const capturedAt = new Date().toISOString();
        const coords = await getCurrentLocation();
        const address = await lookupAddress(coords.latitude, coords.longitude);
        setPhoto({
          asset,
          latitude: coords.latitude,
          longitude: coords.longitude,
          accuracy: coords.accuracy,
          address,
          capturedAt,
        });
        setPhotoReady(false);
        uploaded.current = null;
      }
    } catch (e) {
      Alert.alert('Photo location error', (e as Error).message);
    }
  };

  const record = (action: Action, extra: Extra = {}) =>
    run(async () => {
      if (!user) return;
      try {
        const { latitude, longitude, accuracy } = await getCurrentLocation();
        const actionPoint: RoutePoint = {
          latitude,
          longitude,
          accuracy_m: accuracy,
          captured_at: new Date().toISOString(),
        };
        const savePhoto = async () => {
          const p = extra.photo;
          if (!p) return null;
          if (uploaded.current?.uri === p.asset.uri) return uploaded.current.url;
          if (!photoReady || !photoShot.current) {
            throw new Error('Wait for the photo preview to finish loading, then submit again.');
          }
          const base64 = await photoShot.current.capture();
          const url = await uploadPhoto(user.id, base64);
          uploaded.current = { uri: p.asset.uri, url };
          return url;
        };
        const saveRoute = async () => {
          if (action === 'Start') return { routePoints: [] as RoutePoint[], distance: null as number | null };
          const { data: previous, error } = await supabase
            .from('activity_log')
            .select('latitude, longitude, accuracy_m, recorded_at')
            .eq('user_id', user.id)
            .order('recorded_at', { ascending: false })
            .order('id', { ascending: false })
            .limit(1)
            .maybeSingle();
          if (error) throw new Error('Could not load the previous action: ' + error.message);
          if (!previous) throw new Error('Could not find the previous action for this route.');
          const cutoff = Date.parse(actionPoint.captured_at);
          const queued = (await getRoutePoints(user.id))
            .filter((point) => Date.parse(point.captured_at) <= cutoff)
            .sort((first, second) => Date.parse(first.captured_at) - Date.parse(second.captured_at));
          const routePoints: RoutePoint[] = [
            {
              latitude: previous.latitude,
              longitude: previous.longitude,
              accuracy_m: previous.accuracy_m,
              captured_at: previous.recorded_at,
            },
            ...queued,
            actionPoint,
          ];
          return {
            routePoints,
            distance: queued.length ? routeDistance(routePoints) : null,
          };
        };
        const [address, photoUrl, route] = await Promise.all([
          lookupAddress(latitude, longitude),
          savePhoto(),
          saveRoute(),
        ]);

        let routeMode: 'background' | 'foreground' | null = null;
        if (action === 'Start') {
          await clearRoutePoints(user.id);
          routeMode = await startRouteTracking(user.id, true);
        }

        // recorded_at and time_since_previous are filled in by the database.
        const { data: row, error } = await supabase
          .from('activity_log')
          .insert({
            user_id: user.id,
            username: user.username,
            action,
            latitude,
            longitude,
            accuracy_m: accuracy,
            address,
            comment: extra.comment?.trim() || null,
            photo_url: photoUrl,
            photo_latitude: extra.photo?.latitude ?? null,
            photo_longitude: extra.photo?.longitude ?? null,
            photo_accuracy_m: extra.photo?.accuracy ?? null,
            photo_address: extra.photo?.address ?? null,
            photo_captured_at: extra.photo?.capturedAt ?? null,
            route_distance_km: route.distance === null ? null : metersToKilometers(route.distance),
            route_points_since_previous: route.routePoints,
          })
          .select('recorded_at, time_since_previous')
          .single();
        if (error) {
          if (action === 'Start') await stopRouteTracking();
          throw new Error(error.message);
        }

        if (action === 'Start') setActive(true);
        if (action === 'Start' && routeMode) {
          setRouteNotice(
            routeMode === 'background'
              ? getRouteTrackingWarning() || ''
              : 'Route tracking is foreground-only. Use an installed app build and allow background location for uninterrupted route proof.',
          );
        }
        let postSaveWarning = '';
        if (action === 'End session') {
          setActive(false);
          try {
            await stopRouteTracking();
          } catch (e) {
            postSaveWarning = 'Route tracking could not be stopped: ' + (e as Error).message;
          }
        } else if (getRouteTrackingWarning()) {
          postSaveWarning = getRouteTrackingWarning() || '';
        }
        try {
          if (action === 'End session') {
            await clearRoutePoints(user.id);
          } else {
            await consumeRoutePointsThrough(user.id, actionPoint.captured_at);
          }
        } catch (e) {
          postSaveWarning = [postSaveWarning, 'Saved route samples could not be cleared: ' + (e as Error).message]
            .filter(Boolean)
            .join('\n');
        }
        resetForm();

        const since = formatInterval(row.time_since_previous);
        setLastMsg(
          [
            `${action} recorded at ${formatIndianTime(row.recorded_at)} IST`,
            address || `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`,
            since && `Time since previous action: ${since}`,
            photoUrl && 'Photo saved',
            route.distance !== null && `Distance since previous action: ${formatDistance(metersToKilometers(route.distance))}`,
            action !== 'Start' && route.distance === null && 'Route distance unavailable: no GPS fixes were captured between actions.',
            postSaveWarning,
          ]
            .filter(Boolean)
            .join('\n'),
        );
        if (action === 'Start' && routeMode === 'foreground') {
          Alert.alert(
            'Limited route tracking',
            'Location will be recorded while FieldTrack is open. Use an installed app build and allow background location to keep capturing the route when the app is not in use.',
          );
        }
      } catch (e) {
        Alert.alert('Could not record ' + action, (e as Error).message);
      }
    });

  if (!ready) {
    return (
      <View style={s.center}>
        <ActivityIndicator size="large" />
      </View>
    );
  }

  if (!user) {
    return (
      <SafeAreaView style={s.screen}>
        <StatusBar style="dark" />
        <Text style={s.title}>Field Visit Tracker</Text>
        <TextInput
          style={s.input}
          placeholder="Username"
          autoCapitalize="none"
          autoCorrect={false}
          value={name}
          onChangeText={setName}
        />
        <Btn label="Sign in" onPress={signInUser} disabled={busy} />
        <Btn label="Create account" onPress={signUp} disabled={busy} secondary />
        {busy && <ActivityIndicator style={{ marginTop: 16 }} />}
      </SafeAreaView>
    );
  }

  if (formAction) {
    const photoRequired = PHOTO_REQUIRED[formAction];
    return (
      <SafeAreaView style={s.formScreen}>
        <StatusBar style="dark" />
        <ScrollView contentContainerStyle={s.formContent} keyboardShouldPersistTaps="handled">
          <Text style={s.title}>{formAction}</Text>
          <Text style={s.hint}>Action location is recorded on submit; photo location is sampled immediately after capture.</Text>
          <TextInput
            style={[s.input, s.commentInput]}
            placeholder="Comment (optional)"
            multiline
            maxLength={MAX_COMMENT_LENGTH}
            value={comment}
            onChangeText={setComment}
            editable={!busy}
          />
          {photo && (
            <ViewShot
              ref={photoShot}
              options={{ format: 'jpg', quality: 0.85, result: 'base64' }}
              style={[s.previewShot, { aspectRatio: photo.asset.width / photo.asset.height }]}
            >
              <Image
                source={{ uri: photo.asset.uri }}
                style={s.preview}
                resizeMode="contain"
                onLoad={() => {
                  setPhotoReady(true);
                }}
              />
              <View pointerEvents="none" style={s.photoStamp}>
                <Text style={s.photoStampTitle}>FIELDTRACK · PHOTO EVIDENCE</Text>
                <Text style={s.photoStampAddress} numberOfLines={2}>
                  {photo.address || `${photo.latitude.toFixed(5)}, ${photo.longitude.toFixed(5)}`}
                </Text>
                <Text style={s.photoStampDetails}>
                  Lat {photo.latitude.toFixed(6)}° · Long {photo.longitude.toFixed(6)}°
                </Text>
                <Text style={s.photoStampDetails}>{formatIndianTime(photo.capturedAt)} IST</Text>
              </View>
            </ViewShot>
          )}
          <Btn
            label={photo ? 'Retake photo' : photoRequired ? 'Take proof-of-work photo' : 'Take photo (optional)'}
            onPress={takePhoto}
            disabled={busy}
            secondary
          />
          <Btn
            label="Submit"
            onPress={() => record(formAction, { comment, photo })}
            disabled={busy || (photoRequired && !photo) || (!!photo && !photoReady)}
            big
          />
          <Btn label="Cancel" onPress={resetForm} disabled={busy} secondary />
          {busy && <Text style={s.hint}>Saving…</Text>}
          {photoRequired && !photo && <Text style={s.hint}>A photo is required to submit.</Text>}
        </ScrollView>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={s.screen}>
      <StatusBar style="dark" />
      <Text style={s.title}>Hello, {user.username}</Text>
      {!active ? (
        <Btn label="Start" onPress={() => setFormAction('Start')} disabled={busy} big />
      ) : (
        <>
          <Btn label="Visit Complete" onPress={() => setFormAction('Visit Complete')} disabled={busy} big />
          <Btn label="End session" onPress={() => setFormAction('End session')} disabled={busy} big danger />
        </>
      )}
      {!!lastMsg && <Text style={s.hint}>{lastMsg}</Text>}
      {!!routeNotice && <Text style={s.hint}>{routeNotice}</Text>}
      <View style={{ marginTop: 28 }}>
        <Btn label="My works" onPress={() => router.push('/profile')} secondary />
      </View>
      <TouchableOpacity onPress={logOut} style={{ marginTop: 12 }}>
        <Text style={s.link}>Sign out</Text>
      </TouchableOpacity>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, padding: 24, justifyContent: 'center', backgroundColor: '#fff' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  formScreen: { flex: 1, backgroundColor: '#fff' },
  formContent: { flexGrow: 1, padding: 24, justifyContent: 'center' },
  title: { fontSize: 26, fontWeight: '700', marginBottom: 28, textAlign: 'center', color: '#111' },
  input: { borderWidth: 1, borderColor: '#ccc', borderRadius: 10, padding: 14, fontSize: 18, marginBottom: 16, color: '#111' },
  commentInput: { minHeight: 90, textAlignVertical: 'top' },
  previewShot: { width: '100%', borderRadius: 10, marginBottom: 16, backgroundColor: '#111', overflow: 'hidden' },
  preview: { width: '100%', height: '100%' },
  photoStamp: { position: 'absolute', bottom: 0, left: 0, right: 0, backgroundColor: 'rgba(0,0,0,0.78)', padding: 10 },
  photoStampTitle: { color: '#fff', fontSize: 11, fontWeight: '700' },
  photoStampAddress: { color: '#fff', fontSize: 13, marginTop: 2 },
  photoStampDetails: { color: '#eee', fontSize: 11, marginTop: 2 },
  hint: { textAlign: 'center', marginTop: 20, color: '#444', fontSize: 15 },
  link: { textAlign: 'center', color: '#1a56db', fontSize: 16, padding: 8 },
});
