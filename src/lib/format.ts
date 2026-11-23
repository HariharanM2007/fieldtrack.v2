// All times in the app are shown in Indian Standard Time, whatever timezone the phone is set to.
const TZ = 'Asia/Kolkata';

export const formatIndianTime = (timestamp: string | number | Date) =>
  new Date(timestamp).toLocaleString('en-IN', {
    timeZone: TZ,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });

// Postgres returns an interval like "00:12:34.5" or "1 day 02:03:04"; show it as "12m 34s".
export const formatInterval = (iv?: string | null) => {
  if (!iv) return null;
  const m = iv.match(/^(?:(\d+) days? )?(\d+):(\d{2}):(\d{2})/);
  if (!m) return iv;
  const [, d, h, mi, sec] = m;
  const parts: string[] = [];
  if (d) parts.push(`${d}d`);
  if (+h || d) parts.push(`${+h}h`);
  parts.push(`${+mi}m`, `${+sec}s`);
  return parts.join(' ');
};

const pad = (n: number) => String(n).padStart(2, '0');

/** A calendar day as "YYYY-MM-DD". */
export type Ymd = string;

/** Today's date in IST. */
export const todayIST = (): Ymd => {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
};

/** The date chosen in the phone's date picker (a local Date) as an IST calendar day. */
export const dateToYmd = (d: Date): Ymd => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export const ymdToDate = (ymd: Ymd) => {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(y, m - 1, d);
};

/** Start (inclusive) and end (exclusive) of an IST calendar day, as UTC ISO strings for the database. */
export const istDayRange = (ymd: Ymd): [string, string] => {
  const start = new Date(`${ymd}T00:00:00+05:30`);
  return [start.toISOString(), new Date(start.getTime() + 24 * 60 * 60 * 1000).toISOString()];
};

export const formatYmd = (ymd: Ymd) => {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-IN', {
    timeZone: 'UTC',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
};
