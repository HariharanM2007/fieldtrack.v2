import { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import * as Sharing from 'expo-sharing';
import { Redirect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import ViewShot, { type ViewShotRef } from 'react-native-view-shot';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  Modal,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';

import { OfflineRouteMap } from '@/components/OfflineRouteMap';
import {
  dateToYmd,
  formatInterval,
  formatIndianTime,
  formatYmd,
  istDayRange,
  todayIST,
  ymdToDate,
  type Ymd,
} from '@/lib/format';
import {
  loadOfflineMap,
  offlineMapRegionName,
  routeWithinOfflineMap,
  type OfflineMapData,
} from '@/lib/offlineMap';
import { formatDistance, type RoutePoint } from '@/lib/route';
import { useSession } from '@/lib/session';
import { supabase } from '@/lib/supabase';
import type { Action } from '@/lib/types';

const PAGE_SIZE = 20;

type Work = {
  id: number;
  action: Action;
  recorded_at: string;
  time_since_previous: string | null;
  comment: string | null;
  photo_url: string | null;
  address: string | null;
  photo_latitude: number | null;
  photo_longitude: number | null;
  photo_accuracy_m: number | null;
  photo_address: string | null;
  photo_captured_at: string | null;
  route_distance_km: number | null;
  route_points_since_previous: RoutePoint[];
};

export default function Profile() {
  const { user } = useSession();
  const userId = user?.id;
  const [day, setDay] = useState<Ymd | null>(() => todayIST()); // null = all dates
  const [works, setWorks] = useState<Work[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [viewing, setViewing] = useState<string | null>(null); // photo shown full screen
  const request = useRef(0); // ignores answers that arrive after the filter changed

  const fetchPage = useCallback(
    async (offset: number) => {
      let query = supabase
        .from('activity_log')
        .select(
          'id, action, recorded_at, time_since_previous, comment, photo_url, address, photo_latitude, photo_longitude, photo_accuracy_m, photo_address, photo_captured_at, route_distance_km, route_points_since_previous',
        )
        .eq('user_id', userId ?? '')
        .order('recorded_at', { ascending: false })
        .order('id', { ascending: false })
        .range(offset, offset + PAGE_SIZE - 1);
      if (day) {
        const [from, to] = istDayRange(day);
        query = query.gte('recorded_at', from).lt('recorded_at', to);
      }
      const { data, error: err } = await query;
      if (err) throw new Error(err.message);
      return data as Work[];
    },
    [userId, day],
  );

  // Load the first page whenever the date filter changes or a reload is requested.
  useEffect(() => {
    const id = ++request.current;
    (async () => {
      try {
        const rows = await fetchPage(0);
        if (id !== request.current) return;
        setWorks(rows);
        setHasMore(rows.length === PAGE_SIZE);
        setError(null);
      } catch (e) {
        if (id === request.current) setError((e as Error).message);
      } finally {
        if (id === request.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    })();
  }, [fetchPage, reloadKey]);

  const changeDay = (d: Ymd | null) => {
    if (d === day) return;
    setLoading(true);
    setDay(d);
  };
  const retry = () => {
    setLoading(true);
    setReloadKey((k) => k + 1);
  };
  const pullToRefresh = () => {
    setRefreshing(true);
    setReloadKey((k) => k + 1);
  };

  const loadMore = async () => {
    if (!hasMore || loading || loadingMore || refreshing) return;
    const id = request.current;
    setLoadingMore(true);
    try {
      const rows = await fetchPage(works.length);
      if (id !== request.current) return;
      setWorks((prev) => [...prev, ...rows]);
      setHasMore(rows.length === PAGE_SIZE);
    } catch {
      // Keep what is already shown; scrolling to the end again retries.
    } finally {
      setLoadingMore(false);
    }
  };

  const pickDate = () =>
    DateTimePickerAndroid.open({
      value: day ? ymdToDate(day) : new Date(),
      mode: 'date',
      maximumDate: new Date(),
      onValueChange: (_event, date) => changeDay(dateToYmd(date)),
    });

  if (!user) return <Redirect href="/" />;

  const today = todayIST();

  return (
    <View style={s.screen}>
      <View style={s.filters}>
        <Chip label="Today" selected={day === today} onPress={() => changeDay(today)} />
        <Chip label="Pick date" selected={!!day && day !== today} onPress={pickDate} />
        <Chip label="All dates" selected={day === null} onPress={() => changeDay(null)} />
      </View>
      <Text style={s.summary}>
        {user.username} · {day ? formatYmd(day) : 'All dates'}
        {!loading && !error ? ` · ${works.length}${hasMore ? '+' : ''} ${works.length === 1 ? 'entry' : 'entries'}` : ''}
      </Text>

      {loading ? (
        <ActivityIndicator size="large" style={{ marginTop: 40 }} />
      ) : error ? (
        <View style={s.empty}>
          <Text style={s.emptyText}>Could not load your works.{'\n'}{error}</Text>
          <TouchableOpacity onPress={retry}>
            <Text style={s.link}>Try again</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <FlatList
          data={works}
          keyExtractor={(w) => String(w.id)}
          contentContainerStyle={{ paddingBottom: 24, flexGrow: 1 }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={pullToRefresh} />}
          onEndReached={loadMore}
          onEndReachedThreshold={0.5}
          ListEmptyComponent={
            <View style={s.empty}>
              <Text style={s.emptyText}>{day ? 'No works on this date.' : 'No works yet.'}</Text>
            </View>
          }
          ListFooterComponent={loadingMore ? <ActivityIndicator style={{ margin: 16 }} /> : undefined}
          renderItem={({ item }) => <WorkCard work={item} onOpenPhoto={setViewing} />}
        />
      )}

      <Modal visible={!!viewing} transparent animationType="fade" statusBarTranslucent onRequestClose={() => setViewing(null)}>
        <Pressable style={s.viewer} onPress={() => setViewing(null)}>
          {viewing && <Image source={{ uri: viewing }} style={s.viewerImage} resizeMode="contain" />}
          <Text style={s.viewerHint}>Tap anywhere to close</Text>
        </Pressable>
      </Modal>
    </View>
  );
}

function Chip({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return (
    <TouchableOpacity onPress={onPress} style={[s.chip, selected && s.chipSelected]}>
      <Text style={[s.chipText, selected && s.chipTextSelected]}>{label}</Text>
    </TouchableOpacity>
  );
}

function WorkCard({ work, onOpenPhoto }: { work: Work; onOpenPhoto: (url: string) => void }) {
  const since = formatInterval(work.time_since_previous);
  const distanceKm = work.route_distance_km;
  return (
    <View style={s.card}>
      <View style={s.cardHeader}>
        <Text style={[s.action, work.action === 'End session' && { color: '#c81e1e' }]}>{work.action}</Text>
        <Text style={s.time}>{formatIndianTime(work.recorded_at)}</Text>
      </View>
      <Text style={s.interval}>{since ? `${since} since previous action` : 'First action'}</Text>
      {!!work.address && <Text style={s.address}>{work.address}</Text>}
      {!!work.comment && <Text style={s.comment}>{work.comment}</Text>}
      {distanceKm !== null && work.route_points_since_previous?.length > 1 && (
        <RouteEvidence points={work.route_points_since_previous} distanceKm={distanceKm} />
      )}
      {work.action !== 'Start' &&
        distanceKm === null &&
        work.route_points_since_previous?.length > 1 && (
          <Text style={s.routeUnavailable}>Route distance unavailable: no GPS fixes were captured between actions.</Text>
        )}
      {!!work.photo_url && (
        <TouchableOpacity onPress={() => onOpenPhoto(work.photo_url!)}>
          <Image source={{ uri: work.photo_url }} style={s.thumb} resizeMode="cover" />
        </TouchableOpacity>
      )}
      {work.photo_captured_at && (
        <View style={s.photoDetails}>
          <Text style={s.photoTitle}>Photo location</Text>
          {!!work.photo_address && <Text style={s.address}>{work.photo_address}</Text>}
          {work.photo_latitude !== null && work.photo_longitude !== null && (
            <Text style={s.photoCoordinates}>
              {work.photo_latitude.toFixed(6)}, {work.photo_longitude.toFixed(6)}
              {work.photo_accuracy_m !== null ? ` · ±${Math.round(work.photo_accuracy_m)} m` : ''}
            </Text>
          )}
          <Text style={s.photoCoordinates}>{formatIndianTime(work.photo_captured_at)} IST</Text>
        </View>
      )}
    </View>
  );
}

function RouteEvidence({ points, distanceKm }: { points: RoutePoint[]; distanceKm: number }) {
  const { width: screenWidth } = useWindowDimensions();
  const width = Math.max(200, Math.min(screenWidth - 88, 480));
  const shot = useRef<ViewShotRef | null>(null);
  const [sharing, setSharing] = useState(false);
  const [mapLoading, setMapLoading] = useState(false);
  const [mapData, setMapData] = useState<OfflineMapData | null>(null);
  const [showMap, setShowMap] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);
  const fixCount = Math.max(0, points.length - 2);
  const mapCoversRoute = mapData ? routeWithinOfflineMap(points, mapData) : null;
  const mapVisible = showMap && mapCoversRoute === true;

  const shareRoute = async () => {
    if (sharing) return;
    setSharing(true);
    try {
      if (!(await Sharing.isAvailableAsync())) throw new Error('Image sharing is not available on this device.');
      if (!shot.current) throw new Error('The route image is not ready yet.');
      const uri = await shot.current.capture();
      await Sharing.shareAsync(uri, {
        mimeType: 'image/png',
        dialogTitle: mapVisible ? 'Share street-map route image' : 'Share route image',
      });
    } catch (e) {
      Alert.alert('Could not share route image', e instanceof Error ? e.message : 'An unexpected error occurred.');
    } finally {
      setSharing(false);
    }
  };

  const toggleStreetMap = async () => {
    if (mapVisible) {
      setShowMap(false);
      return;
    }
    if (mapData) {
      if (!routeWithinOfflineMap(points, mapData)) {
        setMapError(`The offline street map covers ${offlineMapRegionName} only.`);
        return;
      }
      setShowMap(true);
      return;
    }
    if (mapLoading) return;

    setMapLoading(true);
    setMapError(null);
    try {
      const localMap = await loadOfflineMap(points);
      setMapData(localMap);
      if (!routeWithinOfflineMap(points, localMap)) {
        setMapError(`The offline street map covers ${offlineMapRegionName} only.`);
        return;
      }
      setShowMap(true);
    } catch (e) {
      setMapError(e instanceof Error ? e.message : 'The offline street map could not be loaded.');
    } finally {
      setMapLoading(false);
    }
  };

  return (
    <View style={s.routeCard}>
      <ViewShot ref={shot} options={{ format: 'png', result: 'tmpfile' }} style={[s.routeImage, { width }]}>
        <View style={s.routeImageHeader}>
          <Text style={s.routeImageBrand}>{mapVisible ? 'FIELDTRACK · STREET MAP' : 'FIELDTRACK · ROUTE TRACE'}</Text>
          <Text style={s.routeImageDistance}>{formatDistance(distanceKm)}</Text>
        </View>
        {mapVisible && mapData ? (
          <OfflineRouteMap map={mapData} points={points} width={width - 24} />
        ) : (
          <RouteTrace points={points} width={width - 24} />
        )}
        <View style={s.routeLegend}>
          <Text style={s.routeStartLabel}>START</Text>
          <Text style={s.routeFixLabel}>{fixCount} GPS fixes</Text>
          <Text style={s.routeEndLabel}>END</Text>
        </View>
        <Text style={s.routeImageTime}>
          {formatIndianTime(points[0].captured_at)} – {formatIndianTime(points[points.length - 1].captured_at)} IST
        </Text>
      </ViewShot>
      <Text style={s.routeCaption}>
        {mapVisible ? `Offline OpenStreetMap · ${offlineMapRegionName}` : 'GPS path preview · not to scale'}
      </Text>
      {mapError && <Text style={s.mapError}>{mapError}</Text>}
      <TouchableOpacity
        onPress={toggleStreetMap}
        disabled={mapLoading || mapCoversRoute === false}
        style={s.shareRouteButton}
      >
        <Text style={s.shareRouteText}>
          {mapLoading
            ? 'Loading offline map…'
            : mapCoversRoute === false
              ? 'Offline map unavailable for this route'
              : mapVisible
                ? 'Show route graphic'
                : 'Show offline street map'}
        </Text>
      </TouchableOpacity>
      <TouchableOpacity onPress={shareRoute} disabled={sharing} style={s.shareRouteButton}>
        <Text style={s.shareRouteText}>
          {sharing ? 'Preparing image…' : mapVisible ? 'Share street-map image' : 'Share route image'}
        </Text>
      </TouchableOpacity>
    </View>
  );
}

function RouteTrace({ points, width }: { points: RoutePoint[]; width: number }) {
  const height = 128;
  const padding = 10;
  const latitudes = points.map((point) => point.latitude);
  const longitudes = points.map((point) => point.longitude);
  const minLatitude = Math.min(...latitudes);
  const maxLatitude = Math.max(...latitudes);
  const minLongitude = Math.min(...longitudes);
  const maxLongitude = Math.max(...longitudes);
  const latitudeRange = maxLatitude - minLatitude || 1;
  const longitudeRange = maxLongitude - minLongitude || 1;
  const positions = points.map((point) => ({
    x: padding + ((point.longitude - minLongitude) / longitudeRange) * (width - padding * 2),
    y: height - padding - ((point.latitude - minLatitude) / latitudeRange) * (height - padding * 2),
  }));
  const first = positions[0];
  const last = positions[positions.length - 1];

  return (
    <View style={[s.routeTrace, { width, height }]}>
      {positions.slice(1).map((point, index) => {
        const previous = positions[index];
        const lineWidth = Math.hypot(point.x - previous.x, point.y - previous.y);
        const angle = (Math.atan2(point.y - previous.y, point.x - previous.x) * 180) / Math.PI;
        return (
          <View
            key={`${index}-${points[index + 1].captured_at}`}
            style={[
              s.routeLine,
              {
                left: (point.x + previous.x - lineWidth) / 2,
                top: (point.y + previous.y) / 2 - 1,
                width: lineWidth,
                transform: [{ rotate: `${angle}deg` }],
              },
            ]}
          />
        );
      })}
      <View style={[s.routeStart, { left: first.x - 5, top: first.y - 5 }]} />
      <View style={[s.routeEnd, { left: last.x - 5, top: last.y - 5 }]} />
    </View>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#fff', paddingHorizontal: 16, paddingTop: 12 },
  filters: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  chip: { borderWidth: 1, borderColor: '#1a56db', borderRadius: 20, paddingVertical: 8, paddingHorizontal: 16 },
  chipSelected: { backgroundColor: '#1a56db' },
  chipText: { color: '#1a56db', fontSize: 15, fontWeight: '600' },
  chipTextSelected: { color: '#fff' },
  summary: { color: '#444', fontSize: 14, marginBottom: 12 },
  empty: { alignItems: 'center', marginTop: 48, paddingHorizontal: 24 },
  emptyText: { color: '#666', fontSize: 16, textAlign: 'center', marginBottom: 12 },
  link: { color: '#1a56db', fontSize: 16, padding: 8 },
  card: { borderWidth: 1, borderColor: '#e2e2e2', borderRadius: 12, padding: 14, marginBottom: 12, backgroundColor: '#fafafa' },
  cardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 },
  action: { fontSize: 17, fontWeight: '700', color: '#1a56db' },
  time: { fontSize: 13, color: '#555', flexShrink: 1, textAlign: 'right' },
  interval: { fontSize: 14, color: '#333', marginTop: 6, fontWeight: '600' },
  address: { fontSize: 13, color: '#666', marginTop: 4 },
  comment: { fontSize: 15, color: '#222', marginTop: 8 },
  thumb: { width: 120, height: 120, borderRadius: 8, marginTop: 10, backgroundColor: '#e8e8e8' },
  routeCard: { marginTop: 12, padding: 10, borderRadius: 8, backgroundColor: '#f0f5fa' },
  routeImage: { padding: 12, borderRadius: 10, backgroundColor: '#f5f7f5' },
  routeImageHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  routeImageBrand: { color: '#333', fontSize: 12, fontWeight: '700' },
  routeImageDistance: { color: '#222', fontSize: 15, fontWeight: '700' },
  routeTrace: { position: 'relative', borderRadius: 8, backgroundColor: '#e0e9f1', overflow: 'hidden' },
  routeLine: { position: 'absolute', height: 3, borderRadius: 2, backgroundColor: '#e56b2f' },
  routeStart: { position: 'absolute', width: 10, height: 10, borderRadius: 5, backgroundColor: '#208a4b' },
  routeEnd: { position: 'absolute', width: 10, height: 10, borderRadius: 5, backgroundColor: '#c81e1e' },
  routeLegend: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 8 },
  routeStartLabel: { color: '#208a4b', fontSize: 11, fontWeight: '700' },
  routeFixLabel: { color: '#555', fontSize: 11 },
  routeEndLabel: { color: '#c81e1e', fontSize: 11, fontWeight: '700' },
  routeImageTime: { color: '#666', fontSize: 10, marginTop: 6 },
  routeCaption: { color: '#666', fontSize: 12, marginTop: 6 },
  mapError: { color: '#8a4b08', fontSize: 12, marginTop: 6 },
  shareRouteButton: { alignSelf: 'flex-start', marginTop: 6, paddingVertical: 6, paddingHorizontal: 10 },
  shareRouteText: { color: '#1a56db', fontSize: 14, fontWeight: '600' },
  routeUnavailable: { color: '#8a4b08', fontSize: 13, marginTop: 10 },
  photoDetails: { marginTop: 10 },
  photoTitle: { color: '#222', fontSize: 14, fontWeight: '700' },
  photoCoordinates: { color: '#666', fontSize: 12, marginTop: 3 },
  viewer: { flex: 1, backgroundColor: 'rgba(0,0,0,0.92)', justifyContent: 'center', alignItems: 'center' },
  viewerImage: { width: '100%', height: '85%' },
  viewerHint: { color: '#bbb', marginTop: 12, fontSize: 14 },
});
