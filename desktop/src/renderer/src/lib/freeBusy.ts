import { cleanUsername } from './account';
import { supabase } from './supabase';

/**
 * Find a time, the same as on the phone: look up someone's @username and see when you're both
 * free. Only when people are busy is shared (start and end times), never what it is.
 *
 * Each person picks who can look: no one (the default), people they share a team or chat with, or
 * anyone with their @username. The phone publishes the next two weeks of busy times from its
 * calendar; the server hands them out through `free_busy_of`, checking that choice every time.
 * The desktop app has no calendar of its own yet, so your side is the busy list your phone shared.
 */

export type Share = 'off' | 'chats' | 'anyone';
export type Span = [number, number];

export const SHARE_LABEL: Record<Share, string> = {
  off: 'No one',
  chats: 'People I chat with',
  anyone: 'Anyone with my @username',
};

const DAY = 86_400_000;
export const AHEAD_DAYS = 14;

export const myTz = (): string | null => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone ?? null;
  } catch {
    return null;
  }
};

/** Wording for errors, including the server not having Find a time yet. */
function problem(error: { code?: string; message?: string } | null, fallback: string): Error {
  const code = error?.code ?? '';
  const m = (error?.message ?? '').toLowerCase();
  if (code === 'P0002') return new Error('No one has that username.');
  if (code === 'PGRST202' || code === 'PGRST205' || code === '42P01' || code === '42883' || m.includes('does not exist') || m.includes('could not find'))
    return new Error('Find a time isn’t switched on for Tentey yet. Try again soon.');
  if (m.includes('fetch') || m.includes('network')) return new Error('Can’t reach Tentey. Check your connection.');
  return new Error(fallback);
}

const cleanSpans = (v: unknown): Span[] =>
  (Array.isArray(v) ? v : [])
    .filter((s): s is Span => Array.isArray(s) && typeof s[0] === 'number' && typeof s[1] === 'number' && s[1] > s[0])
    .map(([s, e]): Span => [s, e]);

export type Mine = { share: Share; busy: Span[]; updatedAt: number | null };

/** Your own choice and the busy times your phone last shared. */
export async function loadMine(userId: string): Promise<Mine> {
  const { data, error } = await supabase.from('free_busy').select('share, busy, updated_at').eq('user_id', userId).maybeSingle();
  if (error) throw problem(error, 'Couldn’t load your Find a time setting.');
  return {
    share: ((data?.share as Share | undefined) ?? 'off') as Share,
    busy: cleanSpans(data?.busy),
    updatedAt: data?.updated_at ? Date.parse(String(data.updated_at)) || null : null,
  };
}

/**
 * Changes who can see when you're free. Turning it off wipes what was shared; turning it on keeps
 * the busy times your phone shared (the phone refreshes them the next time its calendar loads).
 */
export async function setShare(userId: string, share: Share): Promise<void> {
  const row: { user_id: string; share: Share; tz: string | null; busy?: Span[] } = { user_id: userId, share, tz: myTz() };
  if (share === 'off') row.busy = [];
  const { error } = await supabase.from('free_busy').upsert(row);
  if (error) throw problem(error, 'Couldn’t change who can find a time with you.');
}

/**
 * Shares the busy times from the Google Calendar connected on this computer, like the phone does
 * from its calendar: only start and end times, and only if you share with someone.
 */
export async function publishBusy(userId: string, busy: Span[]): Promise<void> {
  await supabase.from('free_busy').update({ busy, tz: myTz() }).eq('user_id', userId).neq('share', 'off');
}

export type Person = { id: string; username: string; name: string };

/** People whose @username starts with what you typed. */
export async function findPeople(query: string): Promise<Person[]> {
  const q = cleanUsername(query.replace(/^@/, '')).replace(/[%_]/g, '');
  if (q.length < 2) return [];
  const { data } = await supabase.from('profiles').select('id, username, name').ilike('username', `${q}%`).limit(8);
  return (data ?? []).map((p) => ({ id: String(p.id), username: String(p.username), name: String(p.name ?? '') }));
}

export type TheirTimes =
  | ({ shared: false } & Person)
  | ({ shared: true; tz: string | null; updatedAt: number; busy: Span[] } & Person);

/** Someone's busy times for the next two weeks, if they share them with you. */
export async function busyOf(username: string): Promise<TheirTimes> {
  const now = Date.now();
  const { data, error } = await supabase.rpc('free_busy_of', {
    p_username: username,
    p_from: new Date(now).toISOString(),
    p_to: new Date(now + AHEAD_DAYS * DAY).toISOString(),
  });
  if (error) throw problem(error, 'Couldn’t look up their times.');
  const d = data as Record<string, unknown>;
  const base = { id: String(d.id), username: String(d.username), name: String(d.name ?? '') };
  if (!d.shared) return { ...base, shared: false };
  return { ...base, shared: true, tz: typeof d.tz === 'string' ? d.tz : null, updatedAt: Date.parse(String(d.updated_at)) || now, busy: cleanSpans(d.busy) };
}

// ---------- working out free windows (the same rules as the phone) ----------

const hourFormats = new Map<string, Intl.DateTimeFormat | null>();
/** Minutes past midnight at `ms` in time zone `zone`, or null if it can't tell. */
function minutesIn(zone: string, ms: number): number | null {
  if (!hourFormats.has(zone)) {
    try {
      hourFormats.set(zone, new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }));
    } catch {
      hourFormats.set(zone, null);
    }
  }
  const f = hourFormats.get(zone);
  if (!f) return null;
  try {
    const parts = f.formatToParts(new Date(ms));
    const h = Number(parts.find((p) => p.type === 'hour')?.value);
    const m = Number(parts.find((p) => p.type === 'minute')?.value);
    return Number.isFinite(h) && Number.isFinite(m) ? (h % 24) * 60 + m : null;
  } catch {
    return null;
  }
}

export type Day = { start: number; windows: Span[] };

const STEP = 15 * 60_000;
export const WORK = { from: 9 * 60, to: 18 * 60 };

/**
 * Windows on each of the next weekdays when a meeting of `minutes` fits for both of you: inside
 * 9 to 6 for you, inside 9 to 6 in their time zone too (when known), clear of both calendars, and
 * at least 15 minutes from now. A window is the span you could book anywhere within.
 */
export function freeWindows(opts: { mine: Span[]; theirs: Span[]; theirTz: string | null; minutes: number; days: number; now?: number }): Day[] {
  const now = opts.now ?? Date.now();
  const len = opts.minutes * 60_000;
  const busy = [...opts.mine, ...opts.theirs].sort((a, b) => a[0] - b[0]);
  const here = myTz();
  const otherTz = opts.theirTz && opts.theirTz !== here ? opts.theirTz : null;
  const clear = (s: number, e: number) => !busy.some(([bs, be]) => bs < e && be > s);
  const inTheirDay = (s: number, e: number) => {
    if (!otherTz) return true;
    const a = minutesIn(otherTz, s);
    const b = minutesIn(otherTz, e - 1);
    if (a === null || b === null) return true;
    return a >= WORK.from && b < WORK.to && b >= a;
  };
  const earliest = Math.ceil((now + STEP) / STEP) * STEP;

  const out: Day[] = [];
  const day = new Date(now);
  day.setHours(0, 0, 0, 0);
  for (let i = 0; out.length < opts.days && i < AHEAD_DAYS; i++, day.setDate(day.getDate() + 1)) {
    const dow = day.getDay();
    if (dow === 0 || dow === 6) continue;
    const open = new Date(day);
    open.setHours(WORK.from / 60, 0, 0, 0);
    const close = new Date(day);
    close.setHours(WORK.to / 60, 0, 0, 0);
    const windows: Span[] = [];
    for (let s = Math.max(open.getTime(), earliest); s + len <= close.getTime(); s += STEP) {
      if (!clear(s, s + len) || !inTheirDay(s, s + len)) continue;
      const last = windows[windows.length - 1];
      if (last && s <= last[1] - len + STEP) last[1] = s + len;
      else windows.push([s, s + len]);
    }
    out.push({ start: day.getTime(), windows });
  }
  return out;
}

// ---------- wording ----------

const timeFmt = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
export const clock = (ms: number) => timeFmt.format(ms).replace(':00', '');

/** "9 – 11 AM", or "11 AM – 1 PM" across noon: as short as a calendar block needs. */
export function range(s: number, e: number): string {
  const a = clock(s);
  const b = clock(e);
  const ma = a.match(/\s?([AaPp]\.?[Mm]\.?)$/);
  const mb = b.match(/\s?([AaPp]\.?[Mm]\.?)$/);
  if (ma && mb && ma[1] === mb[1]) return `${a.slice(0, -ma[0].length)} – ${b}`;
  return `${a} – ${b}`;
}

export function dayLabel(ms: number, now = Date.now()): string {
  const d = new Date(ms);
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const diff = Math.round((new Date(d).setHours(0, 0, 0, 0) - today.getTime()) / DAY);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  return d.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
}

export function ago(ms: number): string {
  const m = Math.max(0, Math.round((Date.now() - ms) / 60_000));
  if (m < 2) return 'just now';
  if (m < 60) return `${m} minutes ago`;
  const h = Math.round(m / 60);
  if (h < 24) return h === 1 ? 'an hour ago' : `${h} hours ago`;
  const d = Math.round(h / 24);
  return d === 1 ? 'yesterday' : `${d} days ago`;
}
