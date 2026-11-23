# Field Visit Tracker

Android app (Expo / React Native + Supabase). A user signs in with a username, taps **Start**, then **Visit Complete** (as many times as needed) and **End session**. Every tap saves the time, the action, GPS coordinates and the reverse-geocoded address to a database you can query with SQL.

**Every button** (Start, Visit Complete, End session) opens a form with a comment and a camera photo. The photo is compulsory for Visit Complete only; change `PHOTO_REQUIRED` at the top of `src/app/index.tsx` to change that. Captured photos are stamped with their address (when available), coordinates and time before upload. The photo location is also stored separately from the action location in `activity_log`. Photos are stored in Supabase Storage (bucket `visit-photos`); the table keeps their link in `photo_url`.

While a work session is active, FieldTrack records GPS route points, including when the app is in the background if the user grants background location access. Each Visit Complete or End session stores the path and estimated distance since the previous action when GPS fixes are available; it reports missing fixes instead of substituting a straight-line distance. Distances are stored and shown in kilometres to three decimal places. My Works can show and share the route on an offline OpenStreetMap-derived street map, including the path, start/end markers, distance and map attribution. The bundled map covers Coimbatore, Tiruppur, Erode, Salem and surrounding areas in Tamil Nadu; routes outside that area retain the route-graphic fallback. Route coordinates are rendered locally and are not sent to a map provider. Tracking stops at **End session** or sign-out. Android shows a persistent location notification while the background route is being recorded.

**My works** (button on the home screen) lists the signed-in user's entries with action, time, time since the previous action, address, comment, geotagged photo, route preview and estimated distance. Tap **Show offline street map** to render a covered route over the bundled map, then share it as an image. Map data is from OpenStreetMap contributors (ODbL); attribution is included in each map image. Tap a photo to enlarge it. Filter by Today, a picked date, or All dates. Dates are IST days.

```
src/app/_layout.tsx    router shell (session provider, "My works" header)
src/app/index.tsx      login, Start / Visit Complete / End session, comment + photo form
src/app/profile.tsx    "My works": the user's own entries, date filter, photos
src/lib/session.tsx    signed-in user + active-session state (shared by the screens)
src/lib/format.ts      IST time, interval and date helpers
src/lib/photos.ts      photo upload to Supabase Storage
src/lib/locationTask.ts background route capture and local route-point queue
src/lib/route.ts       route distance and formatting helpers
src/lib/offlineMap.ts  on-demand offline OpenStreetMap data loader
src/components/OfflineRouteMap.tsx local street map and route renderer
src/lib/supabase.ts    Supabase URL + anon key
src/components/Btn.tsx shared button
supabase/schema.sql    tables, interval trigger, photo bucket, security policies, example queries (safe to re-run)
eas.json               APK (preview) and Play Store (production) build profiles
```

## 1. Database (one time; re-run after pulling an update)
1. Create a project at supabase.com.
2. SQL Editor > New query > paste `supabase/schema.sql` > Run. It adds the photo-location and route columns, converts stored route distances from metres to kilometres, removes the old metre column, and is safe to re-run.
3. Put the Project URL and anon public key (Project Settings > API) into `src/lib/supabase.ts`.

## 2. Run on your phone
```
npm install
npx expo start
```
Open **Expo Go** on the phone and scan the QR code (phone and PC on the same network). Expo Go can record routes only while the app is open; install a development or preview build and grant background location for uninterrupted background route capture. The offline map is bundled with the app and does not need a map-service account or network access.

The PC and phone do not need to share a network after the app is installed as
an APK. For field use, build and install the preview APK:

```
npx eas-cli@latest build -p android --profile preview
```

The installed app sends activity directly to Supabase over mobile data or
Wi-Fi, so the PC can remain switched off or be in another location. The
same-network requirement applies only to connecting Expo Go to the development
Metro server. For development away from the PC's network, use:

```
npx expo start --tunnel
```

## 3. Build an APK to share
```
npm i -g eas-cli
eas login
eas build -p android --profile preview
```
Change `android.package` in `app.json` (currently `com.yourcompany.fieldtrack`) **before** the first build; it can't be changed after publishing. EAS gives a download link for the `.apk`; users allow "install unknown apps" and install it.

## 4. Later: Google Play
`eas build -p android --profile production` creates an `.aab`. Create a Google Play Developer account (one-time fee), then upload it in the Play Console or with `eas submit -p android`.

## Querying data
Supabase > SQL Editor. Examples are at the bottom of `supabase/schema.sql`.
Both `recorded_at` and `device_time` are generated by the server, so two
different devices cannot introduce clock or timezone differences. Run
`supabase/schema.sql` once to set the database display timezone to IST.
To verify it in the SQL Editor:

```sql
select username, action,
       recorded_at at time zone 'Asia/Kolkata' as indian_time
from activity_log
order by recorded_at desc;
```

## Checks
`npm run typecheck`

## Updating an installed app
1. Run `supabase/schema.sql` in Supabase first (older app versions keep working).
2. `npm install`, then test with `npx expo start`. Expo Go provides foreground-only route capture.
3. `npx eas-cli@latest build -p android --profile preview` (each preview build gets a higher version code automatically).
4. Install the new APK over the old one. Do not uninstall, and keep the same `android.package`; users stay signed in.
