-- Field Visit Tracker database. Safe to rerun; preserves data and migrates legacy route distances.
-- Supabase: SQL Editor > New query > paste this whole file > Run

-- ───────────── Tables ─────────────
create table if not exists users (
  id uuid primary key default gen_random_uuid(),
  username text not null unique check (length(btrim(username)) > 0),  -- UNIQUE on text is case sensitive: "Ravi" and "ravi" are different
  created_at timestamptz not null default now()
);

create table if not exists activity_log (
  id bigint generated always as identity primary key,
  user_id uuid not null references users(id),
  username text not null,
  action text not null check (action in ('Start','Visit Complete','End session')),
  recorded_at timestamptz not null default now(),   -- trusted UTC server time
  device_time timestamptz not null default now(),   -- trusted UTC server time
  latitude double precision not null,
  longitude double precision not null,
  accuracy_m real,
  address text                                      -- reverse-geocoded location
);

-- v2: comment + proof-of-work photo (Visit Complete) and time since the user's previous action
alter table activity_log add column if not exists comment text check (length(comment) <= 1000);
alter table activity_log add column if not exists photo_url text;                -- link to the photo stored in Storage
alter table activity_log add column if not exists time_since_previous interval;  -- empty for a user's very first action
alter table activity_log add column if not exists photo_latitude double precision check (photo_latitude between -90 and 90);
alter table activity_log add column if not exists photo_longitude double precision check (photo_longitude between -180 and 180);
alter table activity_log add column if not exists photo_accuracy_m real;
alter table activity_log add column if not exists photo_address text;
alter table activity_log add column if not exists photo_captured_at timestamptz;
alter table activity_log add column if not exists route_distance_km double precision check (route_distance_km >= 0);
alter table activity_log add column if not exists route_points_since_previous jsonb not null default '[]'::jsonb
  check (jsonb_typeof(route_points_since_previous) = 'array');

-- Convert old metre values before removing the legacy column.
do $$
begin
  if exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'activity_log'
      and column_name = 'route_distance_m'
  ) then
    execute 'update public.activity_log
      set route_distance_km = route_distance_m / 1000
      where route_distance_km is null and route_distance_m is not null';
  end if;
end $$;
alter table activity_log drop column if exists route_distance_m;

alter table users enable row level security;
alter table activity_log enable row level security;

-- Display timestamps in IST. Stored values remain exact instants.
alter database postgres set timezone to 'Asia/Kolkata';

-- Existing databases: ensure server timestamps are used consistently.
alter table activity_log alter column recorded_at set default now();
alter table activity_log alter column device_time set default now();
update activity_log set device_time = recorded_at where device_time is null;
alter table activity_log alter column device_time set not null;

-- Speeds up "last action for this user" (runs on every login/app launch) and the interval trigger.
create index if not exists activity_log_user_time_idx on activity_log (user_id, recorded_at desc);

-- ───────────── Time since previous action (calculated by the database) ─────────────
-- For every new row: recorded_at minus the same user's previous row, whatever its action.
-- security definer keeps this working even if the read policy below is tightened later.
create or replace function set_time_since_previous() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  select new.recorded_at - a.recorded_at into new.time_since_previous
  from activity_log a
  where a.user_id = new.user_id
  order by a.recorded_at desc, a.id desc
  limit 1;
  return new;
end $$;

drop trigger if exists activity_log_set_interval on activity_log;
create trigger activity_log_set_interval before insert on activity_log
  for each row execute function set_time_since_previous();

-- Fill the column for rows that already exist (only rows that are still empty).
update activity_log a
set time_since_previous = a.recorded_at - p.prev
from (select id, lag(recorded_at) over (partition by user_id order by recorded_at, id) as prev from activity_log) p
where p.id = a.id and p.prev is not null and a.time_since_previous is null;

-- ───────────── Photo storage ─────────────
-- Photos are files in Supabase Storage; the table keeps the link (photo_url).
-- The bucket is public so a photo_url opens in any browser. File names are random, but anyone who has a link can view it.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('visit-photos', 'visit-photos', true, 5242880, array['image/jpeg'])
on conflict (id) do nothing;

-- ───────────── Security policies ─────────────
-- Temporary open policies (no passwords yet). Tighten when real auth is added.
drop policy if exists "anon sign up" on users;
drop policy if exists "anon look up" on users;
drop policy if exists "anon log" on activity_log;
drop policy if exists "anon read log" on activity_log;
drop policy if exists "anon upload visit photos" on storage.objects;
create policy "anon sign up"  on users        for insert to anon with check (true);
create policy "anon look up"  on users        for select to anon using (true);
create policy "anon log"      on activity_log for insert to anon with check (true);
create policy "anon read log" on activity_log for select to anon using (true);
create policy "anon upload visit photos" on storage.objects for insert to anon with check (bucket_id = 'visit-photos');

-- ───────────── Example queries ─────────────
-- Everything, newest first, in Indian time:
-- select username, action, recorded_at at time zone 'Asia/Kolkata' as indian_time, time_since_previous, comment, photo_url, address
-- from activity_log order by recorded_at desc;
--
-- Visits with their comment, geotagged photo, and preceding route (distance in km):
-- select username, recorded_at, time_since_previous as time_since_last_action, comment,
--   photo_url, photo_address, photo_latitude, photo_longitude, photo_captured_at,
--   route_distance_km, route_points_since_previous
-- from activity_log where action = 'Visit Complete' order by recorded_at desc;
--
-- Total length of each session (from Start to End session), per user:
-- select username, started, ended, ended - started as session_length, visits from (
--   select username, action, recorded_at as ended,
--     max(recorded_at) filter (where action = 'Start') over w as started,
--     count(*) filter (where action = 'Visit Complete') over w as visits
--   from activity_log
--   window w as (partition by user_id order by recorded_at, id rows between unbounded preceding and current row)
-- ) t where action = 'End session' order by ended desc;
--
-- Visits per user and the average time between actions:
-- select username, count(*) filter (where action = 'Visit Complete') as visits, avg(time_since_previous) as avg_gap
-- from activity_log group by username;
