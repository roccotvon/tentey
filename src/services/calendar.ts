import * as Calendar from 'expo-calendar';
import { useEffect } from 'react';
import { AppState, Linking, Platform } from 'react-native';
import { create } from 'zustand';

import type { CalEvent } from '@/domain/types';
import { addDays, fromDateKey, toDateKey, type DateKey } from '@/lib/time';
import { useSettings } from '@/state/settings';

import { pickCalendar } from './cloud';
import { syncMeetingNudges } from './notify';

/**
 * The schedule Tentey draws on and writes to. The iPhone's own calendars carry iCloud plus every
 * Google, Outlook or Exchange account added in iOS Settings, so with full calendar access Tentey
 * can read all of them and add, move or delete events; iOS syncs the changes back to Google and
 * Outlook. Direct Google and Microsoft connections (OAuth) plug into the same CalEvent list later.
 */

type CalState = {
  /** Events by day, fetched a week either side of what's on screen. */
  byDay: Record<DateKey, CalEvent[]>;
  calendars: { id: string; title: string; color?: string; source: string; writable: boolean }[];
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
  if (status === 'granted') await loadAround(toDateKey(new Date()));
  return status === 'granted';
}

/** After sending them to iPhone Settings: when they come back with access on, connect. */
function watchReturn() {
  const sub = AppState.addEventListener('change', async (s) => {
    if (s !== 'active') return;
    sub.remove();
    if ((await calendarPermission(false)) === 'granted') {
      useCalendar.setState({ loadedAt: 0 });
      await loadAround(toDateKey(new Date()));
    }
  });
}

let loading: Promise<void> | null = null;

/** Loads events from a week before to two weeks after `day`. */
export function loadAround(day: DateKey): Promise<void> {
  if (loading) return loading;
  loading = (async () => {
    try {
      if (!native) return;
      if ((await calendarPermission(false)) !== 'granted') return;
      const cals = await Calendar.getCalendars(Calendar.EntityTypes.EVENT);
      const hidden = new Set(useSettings.getState().hiddenCalendars);
      const shown = cals.filter((c) => !hidden.has(c.id));
      const from = fromDateKey(addDays(day, -7));
      const to = fromDateKey(addDays(day, 15));
      const events = shown.length ? await Calendar.listEvents(shown, from, to) : [];
      const color = new Map(cals.map((c) => [c.id, c.color]));
      const writable = new Set(cals.filter((c) => c.allowsModifications).map((c) => c.id));
      const title = new Map(cals.map((c) => [c.id, c.title]));
      const byDay: Record<DateKey, CalEvent[]> = {};
      for (const e of events) {
        const start = new Date(e.startDate).getTime();
        const end = new Date(e.endDate).getTime();
        if (!Number.isFinite(start)) continue;
        const ev: CalEvent = {
          id: `${e.id}@${start}`,
          title: e.title?.trim() || 'Busy',
          start,
          end: Number.isFinite(end) ? end : start,
          allDay: Boolean(e.allDay),
          location: e.location ?? null,
          calendar: title.get(e.calendarId) ?? '',
          color: color.get(e.calendarId) ?? undefined,
          source: 'device',
          eventId: e.id,
          calendarId: e.calendarId,
          editable: writable.has(e.calendarId),
        };
        // A multi-day event shows on each of its days.
        let k = toDateKey(new Date(start));
        const last = toDateKey(new Date(Math.max(start, ev.end - 1)));
        for (let i = 0; i < 40; i++) {
          (byDay[k] ??= []).push(ev);
          if (k >= last) break;
          k = addDays(k, 1);
        }
      }
      for (const k of Object.keys(byDay)) byDay[k].sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.start - b.start);
      useCalendar.setState({
        byDay,
        calendars: cals.map((c) => ({ id: c.id, title: c.title, color: c.color ?? undefined, source: c.source?.name ?? '', writable: c.allowsModifications })),
        loadedAt: Date.now(),
      });
      void syncMeetingNudges(Object.values(byDay).flat());
    } catch {
      // A calendar that won't read leaves the schedule empty rather than breaking the screen.
    } finally {
      loading = null;
    }
  })();
  return loading;
}

/**
 * Calendars are simply on: there's no switch. Once iOS has said yes, every calendar on the phone
 * (iCloud, Google, Outlook) shows up; until then this is false and screens offer one tap to connect.
 */
export const useCalendarsOn = () => useCalendar((s) => s.status === 'granted');

/** Checks (without asking) whether calendar access is on, so screens know which state to show. */
export function checkCalendars(): void {
  void calendarPermission(false).then((st) => {
    if (st === 'granted') void loadAround(toDateKey(new Date()));
  });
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
  }, [day, hidden]);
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

/** Where new events go: the calendar picked in Settings, else the phone's default, else the first writable one. */
/** Calendars nobody adds meetings to by hand. */
const NOT_FOR_EVENTS = /holiday|birthday|feiertag|week numbers|siri suggestions|found in (mail|apps)|subscribed/i;

/**
 * Where a new event goes: the calendar they asked for; else the one they set in Settings; else,
 * with more than one to choose from, Tentey reads what usually lives on each and picks; else the
 * phone's default.
 */
async function targetCalendar(e: NewEvent): Promise<{ cal: Calendar.ExpoCalendar | null; reason: string }> {
  const get = async (id: string) => {
    try {
      return await Calendar.ExpoCalendar.get(id);
    } catch {
      return null;
    }
  };
  const asked = e.calendarId || useSettings.getState().defaultCalendarId;
  if (asked) {
    const cal = await get(asked);
    if (cal) return { cal, reason: e.calendarId ? '' : 'your default' };
  }
  const cals = (await Calendar.getCalendars(Calendar.EntityTypes.EVENT)).filter((c) => c.allowsModifications && !NOT_FOR_EVENTS.test(c.title));
  if (cals.length > 1) {
    try {
      const recent = recentTitles();
      const { calendarId, reason } = await pickCalendar({
        event: { title: e.title, notes: e.notes?.slice(0, 1500), attendees: e.attendees?.slice(0, 30), start: e.start.toISOString() },
        calendars: cals.slice(0, 40).map((c) => ({ id: c.id, title: c.title, source: c.source?.name ?? '', recent: (recent.get(c.id) ?? []).slice(0, 8) })),
      });
      const cal = calendarId ? await get(calendarId) : null;
      if (cal) return { cal, reason };
    } catch {
      // Offline or the server is busy: fall through to the phone's default.
    }
  }
  if (Platform.OS === 'ios') {
    try {
      return { cal: Calendar.getDefaultCalendarSync(), reason: '' };
    } catch {}
  }
  return { cal: cals.find((c) => c.isPrimary) ?? cals[0] ?? null, reason: '' };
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

const refresh = () => {
  useCalendar.setState({ loadedAt: 0 });
  void loadAround(toDateKey(new Date()));
};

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

/** Puts an event on their calendar. Returns its id, or null when calendars aren't connected. */
export async function addEvent(e: NewEvent): Promise<string | null> {
  if (!native || (await calendarPermission(false)) !== 'granted') return null;
  const { cal, reason } = await targetCalendar(e);
  if (!cal) return null;
  const made = await cal.createEvent({
    title: e.title,
    startDate: e.start,
    endDate: e.end,
    allDay: Boolean(e.allDay),
    notes: e.notes,
    location: e.location,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  });
  lastPlaced = { calendar: cal.title, reason };
  refresh();
  return made.id;
}

/** Moves or renames an event they own. */
export async function updateEvent(eventId: string, patch: { title?: string; start?: Date; end?: Date; notes?: string }): Promise<void> {
  const ev = await Calendar.ExpoCalendarEvent.get(eventId);
  await ev.update({
    ...(patch.title !== undefined ? { title: patch.title } : {}),
    ...(patch.start ? { startDate: patch.start } : {}),
    ...(patch.end ? { endDate: patch.end } : {}),
    ...(patch.notes !== undefined ? { notes: patch.notes } : {}),
  });
  refresh();
}

export async function deleteEvent(eventId: string): Promise<void> {
  const ev = await Calendar.ExpoCalendarEvent.get(eventId);
  await ev.delete();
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
