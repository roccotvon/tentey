import type { CalEvent } from '@/domain/types';
import { useSettings } from '@/state/settings';

import { supabase } from './auth';

/**
 * Find a time. You look up someone's @username and see when you're both free to meet.
 * Only when people are busy is ever shared: start and end times, never what the meeting is.
 *
 * Each person chooses who can look (Settings, or the Find a time screen):
 * - off: no one (the default);
 * - chats: people they share a team or a direct message with;
 * - anyone: anyone who knows their @username.
 *
 * While it's on, the app publishes the next two weeks of busy times whenever the calendar loads.
 * The server keeps them in `free_busy` and hands them out through `free_busy_of`, which checks the
 * person's choice (and blocks) on every lookup.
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

const tz = (): string | null => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone ?? null;
  } catch {
    return null;
  }
};

/** Busy spans from calendar events: timed events only, clipped to the window, overlaps merged. */
export function busySpans(events: CalEvent[], from: number, to: number): Span[] {
  const spans = events
    .filter((e) => !e.allDay && e.end > from && e.start < to && e.end > e.start)
    .map((e): Span => [Math.max(e.start, from), Math.min(e.end, to)])
    .sort((a, b) => a[0] - b[0]);
  const out: Span[] = [];
  for (const s of spans) {
    const last = out[out.length - 1];
    if (last && s[0] <= last[1]) last[1] = Math.max(last[1], s[1]);
    else out.push([s[0], s[1]]);
  }
  return out;
}

async function myId(): Promise<string | null> {
  const { data } = await supabase.auth.getSession();
  return data.session?.user.id ?? null;
}

/** Who can see when you're free, as the server has it. Keeps the local copy in step. */
export async function loadShare(): Promise<Share> {
  const id = await myId();
  if (!id) return 'off';
  const { data } = await supabase.from('free_busy').select('share').eq('user_id', id).maybeSingle();
  const share = (data?.share as Share | undefined) ?? 'off';
  useSettings.getState().set({ freeBusy: share });
  return share;
}

let lastSent = '';
let lastSentAt = 0;
// Rounded to the minute, so a reload a few seconds later doesn't count as a change.
const keyOf = (busy: Span[]) => JSON.stringify(busy.map(([s, e]) => [Math.round(s / 60_000), Math.round(e / 60_000)]));

/** Changes who can see when you're free. Turning it off wipes what was shared. */
export async function setShare(share: Share, events?: CalEvent[]): Promise<void> {
  const id = await myId();
  if (!id) throw new Error('Sign in first.');
  const prev = useSettings.getState().freeBusy;
  useSettings.getState().set({ freeBusy: share });
  const now = Date.now();
  const busy = share === 'off' || !events ? [] : busySpans(events, now, now + AHEAD_DAYS * DAY);
  // Without events (calendar not loaded yet) the busy times stay as they were until the next load.
  const row: { user_id: string; share: Share; tz: string | null; busy?: Span[] } = { user_id: id, share, tz: tz() };
  if (events || share === 'off') row.busy = busy;
  const { error } = await supabase.from('free_busy').upsert(row);
  if (error) {
    useSettings.getState().set({ freeBusy: prev });
    throw new Error('Couldn’t change who can find a time with you.');
  }
  lastSent = share === 'off' || !events ? '' : keyOf(busy);
  lastSentAt = share === 'off' ? 0 : now;
}

/**
 * Publishes your busy times for the next two weeks, if you've turned Find a time on.
 * Called after the calendar loads a window that covers them; sends only when something changed
 * (or every half hour, so "as of" stays fresh).
 */
export async function publishBusy(events: CalEvent[], loadedFrom: number, loadedTo: number): Promise<void> {
  if (useSettings.getState().freeBusy === 'off') return;
  const now = Date.now();
  const to = now + AHEAD_DAYS * DAY;
  if (loadedFrom > now || loadedTo < to) return; // this load didn't cover the next two weeks
  const busy = busySpans(events, now, to);
  const key = keyOf(busy);
  if (key === lastSent && now - lastSentAt < 30 * 60_000) return;
  const id = await myId();
  if (!id) return;
  const { error } = await supabase.from('free_busy').update({ busy, tz: tz() }).eq('user_id', id).neq('share', 'off');
  if (!error) {
    lastSent = key;
    lastSentAt = now;
  }
}

export type TheirTimes =
  | { shared: false; id: string; username: string; name: string }
  | { shared: true; id: string; username: string; name: string; tz: string | null; updatedAt: number; busy: Span[] };

/** Someone's busy times for the next two weeks, if they share them with you. */
export async function busyOf(username: string): Promise<TheirTimes> {
  const now = Date.now();
  const { data, error } = await supabase.rpc('free_busy_of', {
    p_username: username,
    p_from: new Date(now).toISOString(),
    p_to: new Date(now + AHEAD_DAYS * DAY).toISOString(),
  });
  if (error) throw new Error(error.code === 'P0002' ? 'No one has that username.' : 'Couldn’t look up their times.');
  const d = data as Record<string, unknown>;
  const base = { id: String(d.id), username: String(d.username), name: String(d.name ?? '') };
  if (!d.shared) return { ...base, shared: false };
  const busy = (Array.isArray(d.busy) ? d.busy : [])
    .filter((s): s is Span => Array.isArray(s) && typeof s[0] === 'number' && typeof s[1] === 'number' && s[1] > s[0])
    .map(([s, e]): Span => [s, e]);
  return { ...base, shared: true, tz: typeof d.tz === 'string' ? d.tz : null, updatedAt: Date.parse(String(d.updated_at)) || now, busy };
}

// ---------- working out free windows ----------

const hourFormats = new Map<string, Intl.DateTimeFormat | null>();
/** Minutes past midnight at `ms` in time zone `zone`, or null if this phone can't tell. */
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
 * Windows on each of the next weekdays when a meeting of `minutes` fits for both of you:
 * inside 9 to 6 for you, inside 9 to 6 in their time zone too (when known), clear of both
 * calendars, and not already past. A window is the span you could book anywhere within.
 */
export function freeWindows(opts: { mine: Span[]; theirs: Span[]; theirTz: string | null; minutes: number; days: number; now?: number }): Day[] {
  const now = opts.now ?? Date.now();
  const len = opts.minutes * 60_000;
  const busy = [...opts.mine, ...opts.theirs].sort((a, b) => a[0] - b[0]);
  const myTz = tz();
  const otherTz = opts.theirTz && opts.theirTz !== myTz ? opts.theirTz : null;
  const clear = (s: number, e: number) => !busy.some(([bs, be]) => bs < e && be > s);
  const inTheirDay = (s: number, e: number) => {
    if (!otherTz) return true;
    const a = minutesIn(otherTz, s);
    const b = minutesIn(otherTz, e - 1);
    if (a === null || b === null) return true;
    return a >= WORK.from && b < WORK.to && b >= a;
  };
  // The earliest start: the next quarter hour at least 15 minutes from now.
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
