import * as Calendar from 'expo-calendar';
import { useEffect } from 'react';
import { AppState, Linking, Platform } from 'react-native';
import { create } from 'zustand';

import type { CalEvent } from '@/domain/types';
import { addDays, fromDateKey, toDateKey, type DateKey } from '@/lib/time';
import { useSettings } from '@/state/settings';
import { toast } from '@/state/ui';

import {
  calendarProviderName,
  connectCalendarAccount,
  connectedCalendarProviders,
  createRemoteEvent,
  deleteRemoteEvent,
  disconnectCalendarAccount,
  isRemoteId,
  loadCalendarAccounts,
  loadRemote,
  updateRemoteEvent,
  useCalendarAccounts,
  type CalendarProvider,
} from './calendarAccounts';
import { pickCalendar } from './cloud';
import { publishBusy } from './freeBusy';
import { syncMeetingNudges } from './notify';
import { GrantExpired } from './oauth';

/**
 * The schedule Tentey draws on and writes to, from two kinds of source merged into one list:
 * - the iPhone's own calendars (iCloud, plus any account added in iOS Settings), through expo-calendar;
 * - Google Calendar and Outlook connected directly with their own sign-in (calendarAccounts.ts).
 * Every event carries its source, and adding, moving or deleting one goes to wherever it lives.
 * The same event seen twice (a Google account both on the phone and connected directly) shows once.
 */

export type CalendarInfo = {
  id: string;
  title: string;
  color?: string;
  /** The account it's in: "iCloud", "Gmail", or the address of a directly connected account. */
  source: string;
  writable: boolean;
  provider?: CalEvent['source'];
  primary?: boolean;
};

type CalState = {
  /** Events by day, fetched a week either side of what's on screen. */
  byDay: Record<DateKey, CalEvent[]>;
  /** Every calendar, from the phone and from connected accounts. */
  calendars: CalendarInfo[];
  /** Access to the iPhone's own calendars. */
  status: 'unknown' | 'granted' | 'denied' | 'unavailable';
  loadedAt: number;
};

export const useCalendar = create<CalState>()(() => ({ byDay: {}, calendars: [], status: 'unknown', loadedAt: 0 }));

const native = Platform.OS === 'ios' || Platform.OS === 'android';

export async function calendarPermission(ask: boolean): Promise<CalState['status']> {
  if (!native) {
    useCalendar.setState({ status: 'unavailable' });
    return 'unavailable';
  }
  try {
    const res = ask ? await Calendar.requestCalendarPermissions() : await Calendar.getCalendarPermissions();
    const status = res.granted ? 'granted' : res.canAskAgain && !ask ? 'unknown' : 'denied';
    useCalendar.setState({ status });
    return status;
  } catch {
    useCalendar.setState({ status: 'unavailable' });
    return 'unavailable';
  }
}

/**
 * Turns on the phone's calendars: asks iOS, then loads. iOS only asks once, so after a "Don't
 * Allow" this opens Tentey's page in iPhone Settings instead, and the calendars load as soon as they
 * switch it on and come back (see `watchReturn`).
 */
export async function connectDeviceCalendars(): Promise<boolean> {
  const before = await calendarPermission(false);
  if (before === 'denied') {
    watchReturn();
    void Linking.openSettings();
    return false;
  }
  const status = await calendarPermission(true);
  if (status === 'granted') await reload();
  return status === 'granted';
}

/** After sending them to iPhone Settings: when they come back with access on, connect. */
function watchReturn() {
  const sub = AppState.addEventListener('change', async (s) => {
    if (s !== 'active') return;
    sub.remove();
    if ((await calendarPermission(false)) === 'granted') await reload();
  });
}

type Loaded = { calendars: CalendarInfo[]; events: CalEvent[] };
const EMPTY: Loaded = { calendars: [], events: [] };

/** The iPhone's own calendars between two times; empty without access. */
async function loadDevice(from: Date, to: Date, hidden: Set<string>): Promise<Loaded> {
  if (!native || (await calendarPermission(false)) !== 'granted') return EMPTY;
  const cals = await Calendar.getCalendars(Calendar.EntityTypes.EVENT);
  const shown = cals.filter((c) => !hidden.has(c.id));
  const raw = shown.length ? await Calendar.listEvents(shown, from, to) : [];
  const byId = new Map(cals.map((c) => [c.id, c]));
  const events: CalEvent[] = [];
  for (const e of raw) {
    const start = new Date(e.startDate).getTime();
    const end = new Date(e.endDate).getTime();
    if (!Number.isFinite(start)) continue;
    const cal = byId.get(e.calendarId);
    events.push({
      id: `${e.id}@${start}`,
      title: e.title?.trim() || 'Busy',
      start,
      end: Number.isFinite(end) ? end : start,
      allDay: Boolean(e.allDay),
      location: e.location ?? null,
      calendar: cal?.title ?? '',
      color: cal?.color ?? undefined,
      source: 'device',
      eventId: e.id,
      calendarId: e.calendarId,
      editable: Boolean(cal?.allowsModifications),
    });
  }
  return {
    calendars: cals.map((c) => ({ id: c.id, title: c.title, color: c.color ?? undefined, source: c.source?.name ?? '', writable: c.allowsModifications, provider: 'device', primary: c.isPrimary })),
    events,
  };
}

/** What each connected account returned last, kept so a blip offline doesn't empty the schedule. */
const remoteCache: Partial<Record<CalendarProvider, Loaded & { from: number; to: number; at: number; hidden: string }>> = {};
const REMOTE_FRESH = 2 * 60_000;

async function loadAccount(p: CalendarProvider, from: Date, to: Date, hidden: Set<string>): Promise<Loaded> {
  const cached = remoteCache[p];
  const hiddenKey = [...hidden].filter((id) => id.startsWith(`${p}:`)).sort().join(',');
  if (cached && cached.hidden === hiddenKey && cached.from <= from.getTime() && cached.to >= to.getTime() && Date.now() - cached.at < REMOTE_FRESH) return cached;
  try {
    const got = await loadRemote(p, from, to, hidden);
    const loaded: Loaded = {
      calendars: got.calendars.map(({ id, title, color, source, writable, primary, provider }) => ({ id, title, color, source, writable, primary, provider })),
      events: got.events,
    };
    remoteCache[p] = { ...loaded, from: from.getTime(), to: to.getTime(), at: Date.now(), hidden: hiddenKey };
    return loaded;
  } catch (e) {
    if (e instanceof GrantExpired) {
      // The sign-in was revoked or expired: let the account go quietly and say so once.
      await expired(p);
      return EMPTY;
    }
    // Offline or the provider is busy: keep showing what we had.
    return cached ?? EMPTY;
  }
}

/** One copy of each meeting: an event with the same title and start as one already kept is dropped. */
function dedupe(events: CalEvent[]): CalEvent[] {
  const seen = new Set<string>();
  const out: CalEvent[] = [];
  for (const e of events) {
    const key = `${e.title.trim().toLowerCase()}|${e.start}|${e.allDay ? 1 : 0}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(e);
  }
  return out;
}

let loading: Promise<void> | null = null;
let stale = false;
let lastDay: DateKey | null = null;
let loadingDay: DateKey | null = null;

/** Loads events from a week before to two weeks after `day`, from the phone and every connected account. */
export function loadAround(day: DateKey): Promise<void> {
  lastDay = day;
  if (loading) {
    // Asked for a different week while one is loading: load that one next.
    if (day !== loadingDay) stale = true;
    return loading;
  }
  loadingDay = day;
  loading = (async () => {
    try {
      const deviceOn = native && (await calendarPermission(false)) === 'granted';
      const providers = connectedCalendarProviders();
      if (!deviceOn && !providers.length) {
        useCalendar.setState({ byDay: {}, calendars: [], loadedAt: Date.now() });
        return;
      }
      const hidden = new Set(useSettings.getState().hiddenCalendars);
      const from = fromDateKey(addDays(day, -7));
      const to = fromDateKey(addDays(day, 15));
      const [device, ...remote] = await Promise.all([
        loadDevice(from, to, hidden).catch(() => null),
        ...providers.map((p) => loadAccount(p, from, to, hidden)),
      ]);
      // A phone calendar that won't read keeps what was there rather than breaking the screen.
      const deviceNow = device ?? {
        calendars: useCalendar.getState().calendars.filter((c) => c.provider === 'device'),
        events: Object.values(useCalendar.getState().byDay)
          .flat()
          .filter((e) => e.source === 'device'),
      };
      // Directly connected accounts come first, so they're the copy kept when a meeting shows up twice.
      const events = dedupe([...remote.flatMap((r) => r.events), ...deviceNow.events]);
      const byDay: Record<DateKey, CalEvent[]> = {};
      for (const ev of events) {
        // A multi-day event shows on each of its days.
        let k = toDateKey(new Date(ev.start));
        const last = toDateKey(new Date(Math.max(ev.start, ev.end - 1)));
        for (let i = 0; i < 40; i++) {
          const list = (byDay[k] ??= []);
          if (!list.includes(ev)) list.push(ev);
          if (k >= last) break;
          k = addDays(k, 1);
        }
      }
      for (const k of Object.keys(byDay)) byDay[k].sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.start - b.start);
      useCalendar.setState({ byDay, calendars: [...deviceNow.calendars, ...remote.flatMap((r) => r.calendars)], loadedAt: Date.now() });
      void syncMeetingNudges(events);
      // Find a time: shares only when you're busy (never what it is), and only if you turned it on.
      void publishBusy(events, from.getTime(), to.getTime()).catch(() => undefined);
    } catch {
      // A calendar that won't read leaves the schedule as it was rather than breaking the screen.
    } finally {
      loading = null;
      loadingDay = null;
      // Something changed while this load ran (an account connected, an event added): load again.
      if (stale) {
        stale = false;
        void loadAround(lastDay ?? day);
      }
    }
  })();
  return loading;
}

/** Throws away cached account data and loads again, now or as soon as the running load finishes. */
function reload(day?: DateKey): Promise<void> {
  for (const p of Object.keys(remoteCache) as CalendarProvider[]) delete remoteCache[p];
  useCalendar.setState({ loadedAt: 0 });
  if (loading) {
    stale = true;
    // Resolves once the follow-up load (started as the running one finishes) is done too.
    return loading.then(() => loading ?? undefined);
  }
  return loadAround(day ?? lastDay ?? toDateKey(new Date()));
}

/**
 * Calendars are simply on: there's no switch. Once iOS has said yes, or a Google or Outlook account
 * is connected, events show up; until then this is false and screens offer one tap to connect.
 */
export const useCalendarsOn = () => {
  const device = useCalendar((s) => s.status === 'granted');
  const accounts = useCalendarAccounts((s) => Object.keys(s.accounts).length > 0);
  return device || accounts;
};

/** Checks (without asking) whether any calendar is connected, and loads if so. Run once at launch. */
export function checkCalendars(): void {
  void Promise.all([calendarPermission(false), loadCalendarAccounts().catch(() => {})]).then(([st]) => {
    if (st === 'granted' || connectedCalendarProviders().length) void loadAround(toDateKey(new Date()));
  });
}

/** Connects Google Calendar or Outlook and loads its events. Returns the address, or null if they backed out. */
export async function connectCalendar(p: CalendarProvider): Promise<string | null> {
  const email = await connectCalendarAccount(p);
  if (email) await reload();
  return email;
}

/** Signs an account out and forgets its settings (default calendar, hidden calendars). Doesn't reload. */
async function forget(p: CalendarProvider): Promise<void> {
  delete remoteCache[p];
  await disconnectCalendarAccount(p).catch(() => {});
  const prefix = `${p}:`;
  const { defaultCalendarId, hiddenCalendars, set } = useSettings.getState();
  set({ defaultCalendarId: defaultCalendarId.startsWith(prefix) ? '' : defaultCalendarId, hiddenCalendars: hiddenCalendars.filter((id) => !id.startsWith(prefix)) });
}

/** A connected account's sign-in was revoked or expired: disconnect it and say so. Never throws. */
async function expired(p: CalendarProvider): Promise<void> {
  if (!useCalendarAccounts.getState().accounts[p]) return;
  await forget(p);
  toast(`${calendarProviderName(p)} was disconnected. Connect it again in Settings.`, { tone: 'warn' });
}

/** Disconnects Google Calendar or Outlook; its events leave the schedule. */
export async function disconnectCalendar(p: CalendarProvider): Promise<void> {
  await forget(p);
  await reload();
}

/** Events on one day, loading them when needed and refreshing when the app comes back. */
export function useDayEvents(day: DateKey): CalEvent[] {
  const on = useCalendarsOn();
  const hidden = useSettings((s) => s.hiddenCalendars);
  const events = useCalendar((s) => s.byDay[day]);
  useEffect(() => {
    void loadAround(day);
    const sub = AppState.addEventListener('change', (s) => s === 'active' && void loadAround(day));
    return () => sub.remove();
  }, [day, hidden, on]);
  return on ? (events ?? []) : [];
}

/** Events overlapping a time window (for naming a note after the meeting it was in). */
export function eventsBetween(start: number, end: number): CalEvent[] {
  const { byDay } = useCalendar.getState();
  const seen = new Set<string>();
  const out: CalEvent[] = [];
  for (const k of [toDateKey(new Date(start)), toDateKey(new Date(end))]) {
    for (const e of byDay[k] ?? []) {
      if (seen.has(e.id) || e.allDay) continue;
      if (e.start < end && e.end > start) {
        seen.add(e.id);
        out.push(e);
      }
    }
  }
  return out;
}

export function eventsOn(day: DateKey): CalEvent[] {
  return useCalendar.getState().byDay[day] ?? [];
}

/** Calendars nobody adds meetings to by hand. */
const NOT_FOR_EVENTS = /holiday|birthday|feiertag|week numbers|siri suggestions|found in (mail|apps)|subscribed|contacts/i;

/** Where an event is going: a calendar on the phone, or one in a connected Google or Outlook account. */
type Target = { kind: 'device'; cal: Calendar.ExpoCalendar; title: string } | { kind: 'remote'; id: string; title: string };

/** Writable calendars in connected accounts, loading them first if they haven't been yet. */
async function remoteCalendars(): Promise<CalendarInfo[]> {
  const providers = connectedCalendarProviders();
  if (!providers.length) return [];
  const has = () => useCalendar.getState().calendars.some((c) => c.provider && c.provider !== 'device');
  if (!has()) await loadAround(lastDay ?? toDateKey(new Date()));
  return useCalendar.getState().calendars.filter((c) => c.provider && c.provider !== 'device' && c.writable && providers.includes(c.provider as CalendarProvider));
}

/**
 * Where a new event goes: the calendar they asked for; else the one they set in Settings; else,
 * with more than one to choose from (on the phone and in connected accounts), Tentey reads what
 * usually lives on each and picks; else the phone's default, else a connected account's main calendar.
 */
async function targetCalendar(e: NewEvent, deviceOn: boolean): Promise<{ target: Target | null; reason: string }> {
  const remote = await remoteCalendars();
  const resolve = async (id: string): Promise<Target | null> => {
    if (isRemoteId(id)) {
      const c = remote.find((r) => r.id === id);
      return c ? { kind: 'remote', id: c.id, title: c.title } : null;
    }
    if (!deviceOn) return null;
    try {
      const cal = await Calendar.ExpoCalendar.get(id);
      return { kind: 'device', cal, title: cal.title };
    } catch {
      return null;
    }
  };
  const asked = e.calendarId || useSettings.getState().defaultCalendarId;
  if (asked) {
    const t = await resolve(asked);
    if (t) return { target: t, reason: e.calendarId ? '' : 'your default' };
  }
  const device = deviceOn ? (await Calendar.getCalendars(Calendar.EntityTypes.EVENT)).filter((c) => c.allowsModifications && !NOT_FOR_EVENTS.test(c.title)) : [];
  const choices = [
    ...device.map((c) => ({ id: c.id, title: c.title, source: c.source?.name ?? '' })),
    ...remote.filter((c) => !NOT_FOR_EVENTS.test(c.title)).map((c) => ({ id: c.id, title: c.title, source: `${c.provider === 'google' ? 'Google' : 'Outlook'} ${c.source}` })),
  ];
  if (choices.length > 1) {
    try {
      const recent = recentTitles();
      const { calendarId, reason } = await pickCalendar({
        event: { title: e.title, notes: e.notes?.slice(0, 1500), attendees: e.attendees?.slice(0, 30), start: e.start.toISOString() },
        calendars: choices.slice(0, 40).map((c) => ({ ...c, recent: (recent.get(c.id) ?? []).slice(0, 8) })),
      });
      const t = calendarId ? await resolve(calendarId) : null;
      if (t) return { target: t, reason };
    } catch {
      // Offline or the server is busy: fall through to the default.
    }
  }
  if (deviceOn && Platform.OS === 'ios') {
    try {
      const cal = Calendar.getDefaultCalendarSync();
      return { target: { kind: 'device', cal, title: cal.title }, reason: '' };
    } catch {}
  }
  const main = remote.find((c) => c.primary) ?? remote[0];
  if (main) return { target: { kind: 'remote', id: main.id, title: main.title }, reason: '' };
  const fallback = device.find((c) => c.isPrimary) ?? device[0];
  return { target: fallback ? { kind: 'device', cal: fallback, title: fallback.title } : null, reason: '' };
}

/** A few recent event titles per calendar (de-duplicated), from what's already loaded. */
function recentTitles(): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const now = Date.now();
  const all = Object.values(useCalendar.getState().byDay)
    .flat()
    .filter((ev) => !ev.allDay && ev.calendarId)
    .sort((a, b) => Math.abs(a.start - now) - Math.abs(b.start - now));
  for (const ev of all) {
    const list = out.get(ev.calendarId!) ?? [];
    if (list.length < 8 && !list.includes(ev.title)) list.push(ev.title.slice(0, 120));
    out.set(ev.calendarId!, list);
  }
  return out;
}

const refresh = () => void reload();

type NewEvent = {
  title: string;
  start: Date;
  end: Date;
  allDay?: boolean;
  notes?: string;
  location?: string;
  /** Who it's with; helps Tentey pick the right calendar. */
  attendees?: string[];
  /** Put it on this calendar instead of letting Tentey choose. */
  calendarId?: string;
};

let lastPlaced: { calendar: string; reason: string } | null = null;
/** Where the last event went, for the confirmation ("Added to Work"). */
export const lastPlacement = () => lastPlaced;

/**
 * A connected account turned a change down because the sign-in is gone: disconnect it, say so,
 * and pass the error on so the screen shows its own message.
 */
async function guard<T>(eventOrCalendarId: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    if (e instanceof GrantExpired) {
      await expired(eventOrCalendarId.split(':')[0] as CalendarProvider);
      refresh();
    }
    throw e;
  }
}

/** Puts an event on their calendar. Returns its id, or null when no calendar is connected. */
export async function addEvent(e: NewEvent): Promise<string | null> {
  const deviceOn = native && (await calendarPermission(false)) === 'granted';
  if (!deviceOn && !connectedCalendarProviders().length) return null;
  const { target, reason } = await targetCalendar(e, deviceOn);
  if (!target) return null;
  let id: string;
  if (target.kind === 'remote') {
    id = await guard(target.id, () => createRemoteEvent(target.id, { title: e.title, start: e.start, end: e.end, allDay: e.allDay, notes: e.notes, location: e.location }));
  } else {
    const made = await target.cal.createEvent({
      title: e.title,
      startDate: e.start,
      endDate: e.end,
      allDay: Boolean(e.allDay),
      notes: e.notes,
      location: e.location,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
    id = made.id;
  }
  lastPlaced = { calendar: target.title, reason };
  refresh();
  return id;
}

/** Moves or renames an event they own, wherever it lives. */
/** A phone-calendar event, or for a repeating one the occurrence that starts at `occurrence`. */
async function deviceEvent(eventId: string, occurrence?: Date) {
  const ev = await Calendar.ExpoCalendarEvent.get(eventId);
  return occurrence ? ev.getOccurrenceSync({ instanceStartDate: occurrence, futureEvents: false }) : ev;
}

/** `occurrence`: for a repeating event, which one (by its start); only that one changes. */
export async function updateEvent(eventId: string, patch: { title?: string; start?: Date; end?: Date; notes?: string }, occurrence?: Date): Promise<void> {
  if (isRemoteId(eventId)) {
    await guard(eventId, () => updateRemoteEvent(eventId, patch));
  } else {
    const ev = await deviceEvent(eventId, occurrence);
    await ev.update({
      ...(patch.title !== undefined ? { title: patch.title } : {}),
      ...(patch.start ? { startDate: patch.start } : {}),
      ...(patch.end ? { endDate: patch.end } : {}),
      ...(patch.notes !== undefined ? { notes: patch.notes } : {}),
    });
  }
  refresh();
}

export async function deleteEvent(eventId: string, occurrence?: Date): Promise<void> {
  if (isRemoteId(eventId)) {
    await guard(eventId, () => deleteRemoteEvent(eventId));
  } else {
    const ev = await deviceEvent(eventId, occurrence);
    await ev.delete();
  }
  refresh();
}

/** A plan's start ("2026-12-18T13:00" or "2026-12-18") as local dates. */
export function planTimes(start: string, minutes: number): { start: Date; end: Date; allDay: boolean } {
  const allDay = start.length === 10;
  const [y, m, d] = start.slice(0, 10).split('-').map(Number);
  const [hh, mm] = allDay ? [0, 0] : start.slice(11, 16).split(':').map(Number);
  const s = new Date(y, m - 1, d, hh, mm);
  return { start: s, end: allDay ? new Date(y, m - 1, d + 1) : new Date(s.getTime() + minutes * 60_000), allDay };
}

export { calendarProviderName, calendarProviderReady, CALENDAR_PROVIDERS, useCalendarAccounts, type CalendarProvider } from './calendarAccounts';
