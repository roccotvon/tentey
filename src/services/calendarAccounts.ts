import { create } from 'zustand';

import type { CalEvent } from '@/domain/types';
import { track } from '@/lib/analytics';
import { toDateKey } from '@/lib/time';

import { accessToken, GrantExpired, GRANTS, oauthReady, readGrant, signIn, signOut, writeGrant, type OAuthProvider } from './oauth';

/**
 * Google Calendar and Outlook connected directly, with their own sign-in (separate from sending
 * mail, so the consent screen only asks about calendars). Reads events, and adds, moves and deletes
 * them, straight from the phone to Google or Microsoft. Plain functions over plain data: calendar.ts
 * merges what these return into the same schedule as the iPhone's own calendars.
 *
 * Ids: calendars are `google:<calendar>`, events `google:<calendar>:<event>` (each part URI-encoded),
 * so anything holding an event id (a note's plan, the event sheet) can route a change to the right place.
 */

export type CalendarProvider = OAuthProvider;
export const CALENDAR_PROVIDERS: CalendarProvider[] = ['google', 'microsoft'];

const GRANT = GRANTS.calendar;

export const calendarProviderName = (p: CalendarProvider) => (p === 'google' ? 'Google Calendar' : 'Outlook');
export const calendarProviderReady = (p: CalendarProvider) => oauthReady(p);

/** Which calendar accounts are connected (addresses only; tokens stay in the keychain). */
export const useCalendarAccounts = create<{ accounts: Partial<Record<CalendarProvider, string>>; loaded: boolean }>(() => ({ accounts: {}, loaded: false }));

export const connectedCalendarProviders = () => CALENDAR_PROVIDERS.filter((p) => useCalendarAccounts.getState().accounts[p]);

function remember(p: CalendarProvider, email: string | null) {
  useCalendarAccounts.setState((s) => {
    const accounts = { ...s.accounts };
    if (email) accounts[p] = email;
    else delete accounts[p];
    return { accounts };
  });
}

export async function loadCalendarAccounts(): Promise<void> {
  const [g, m] = await Promise.all([readGrant(GRANT.google), readGrant(GRANT.microsoft)]);
  useCalendarAccounts.setState({ loaded: true, accounts: { ...(g ? { google: g.email } : {}), ...(m ? { microsoft: m.email } : {}) } });
}

const REQUIRED: Record<CalendarProvider, string[]> = {
  google: ['https://www.googleapis.com/auth/calendar.readonly', 'https://www.googleapis.com/auth/calendar.events'],
  microsoft: [],
};

/** Signs in and asks for calendar access. Returns the address, or null if they backed out. */
export async function connectCalendarAccount(p: CalendarProvider): Promise<string | null> {
  const saved = await signIn(GRANT[p], REQUIRED[p]);
  if (!saved) return null;
  remember(p, saved.email);
  track('calendar_connected', { provider: p });
  return saved.email;
}

export async function disconnectCalendarAccount(p: CalendarProvider): Promise<void> {
  await signOut(GRANT[p]);
  remember(p, null);
}

// ---------- ids ----------

const enc = encodeURIComponent;
const dec = decodeURIComponent;

export const isRemoteId = (id: string | undefined | null): boolean => Boolean(id && (id.startsWith('google:') || id.startsWith('microsoft:')));

function parseId(id: string): { provider: CalendarProvider; calendar: string; event: string } {
  const [provider, calendar = '', event = ''] = id.split(':');
  return { provider: provider as CalendarProvider, calendar: dec(calendar), event: dec(event) };
}

const calendarKey = (p: CalendarProvider, calendar: string) => `${p}:${enc(calendar)}`;
const eventKey = (p: CalendarProvider, calendar: string, event: string) => `${p}:${enc(calendar)}:${enc(event)}`;

// ---------- http ----------

/** Thrown by a provider call that failed for a reason other than the sign-in (offline, a 5xx). */
export class CalendarApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/**
 * Calls the provider with a fresh token. A 401 gets one retry with a refreshed token; if that's
 * refused too, the grant is gone and this throws GrantExpired.
 */
async function call(p: CalendarProvider, url: string, init: RequestInit & { json?: unknown } = {}, retried = false): Promise<Response> {
  const { token } = await accessToken(GRANT[p]);
  const { json, headers, ...rest } = init;
  const res = await fetch(url, {
    ...rest,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(json !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(headers as Record<string, string> | undefined),
    },
    ...(json !== undefined ? { body: JSON.stringify(json) } : {}),
  });
  if (res.status === 401) {
    if (retried) throw new GrantExpired(`Reconnect ${calendarProviderName(p)} in Settings.`);
    // The token was turned down before it expired: force a refresh and try once more.
    const saved = await readGrant(GRANT[p]);
    if (!saved) throw new GrantExpired(`Connect ${calendarProviderName(p)} first.`);
    await writeGrant(GRANT[p], { ...saved, expiresAt: 0 });
    return call(p, url, init, true);
  }
  return res;
}

async function getJson<T>(p: CalendarProvider, url: string, headers?: Record<string, string>): Promise<T> {
  const res = await call(p, url, { headers });
  if (!res.ok) throw new CalendarApiError(`${calendarProviderName(p)} answered ${res.status}`, res.status);
  return (await res.json()) as T;
}

async function send(p: CalendarProvider, method: 'POST' | 'PATCH' | 'DELETE', url: string, json?: unknown): Promise<Response> {
  const res = await call(p, url, { method, json });
  // Deleting something that's already gone is fine.
  if (method === 'DELETE' && (res.status === 404 || res.status === 410)) return res;
  if (!res.ok) throw new CalendarApiError(`${calendarProviderName(p)} didn’t accept that change (${res.status})`, res.status);
  return res;
}

// ---------- reading ----------

export type RemoteCalendar = { id: string; title: string; color?: string; source: string; writable: boolean; primary: boolean; provider: CalendarProvider };
export type RemoteLoad = { calendars: RemoteCalendar[]; events: CalEvent[] };

/** Local midnight of a YYYY-MM-DD date. */
const localDay = (s: string) => {
  const [y, m, d] = s.slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d).getTime();
};

const GOOGLE = 'https://www.googleapis.com/calendar/v3';
const GRAPH = 'https://graph.microsoft.com/v1.0';

type GCalendar = { id: string; summary?: string; summaryOverride?: string; backgroundColor?: string; accessRole?: string; primary?: boolean; selected?: boolean; hidden?: boolean };
type GTime = { date?: string; dateTime?: string };
type GEvent = {
  id: string;
  status?: string;
  summary?: string;
  location?: string;
  start?: GTime;
  end?: GTime;
  attendees?: { self?: boolean; responseStatus?: string }[];
};

async function loadGoogle(from: Date, to: Date, hidden: Set<string>, email: string): Promise<RemoteLoad> {
  const list = await getJson<{ items?: GCalendar[] }>('google', `${GOOGLE}/users/me/calendarList?minAccessRole=reader&maxResults=250`);
  const cals = (list.items ?? []).filter((c) => !c.hidden && c.selected !== false);
  const calendars: RemoteCalendar[] = cals.map((c) => ({
    id: calendarKey('google', c.id),
    title: c.summaryOverride || c.summary || 'Google Calendar',
    color: c.backgroundColor || undefined,
    source: email,
    writable: c.accessRole === 'owner' || c.accessRole === 'writer',
    primary: Boolean(c.primary),
    provider: 'google',
  }));
  const events: CalEvent[] = [];
  await Promise.all(
    cals.slice(0, 25).map(async (c, i) => {
      const cal = calendars[i];
      if (hidden.has(cal.id)) return;
      let page: string | undefined;
      try {
        for (let n = 0; n < 4; n++) {
          const q = new URLSearchParams({
            timeMin: from.toISOString(),
            timeMax: to.toISOString(),
            singleEvents: 'true',
            orderBy: 'startTime',
            maxResults: '250',
            ...(page ? { pageToken: page } : {}),
          });
          const res = await getJson<{ items?: GEvent[]; nextPageToken?: string }>('google', `${GOOGLE}/calendars/${enc(c.id)}/events?${q}`);
          for (const e of res.items ?? []) {
            if (e.status === 'cancelled') continue;
            if (e.attendees?.find((a) => a.self)?.responseStatus === 'declined') continue;
            const allDay = Boolean(e.start?.date);
            const start = allDay ? localDay(e.start!.date!) : Date.parse(e.start?.dateTime ?? '');
            const endRaw = allDay ? (e.end?.date ? localDay(e.end.date) : start) : Date.parse(e.end?.dateTime ?? '');
            if (!Number.isFinite(start)) continue;
            events.push({
              id: `google:${enc(c.id)}:${enc(e.id)}@${start}`,
              title: e.summary?.trim() || 'Busy',
              start,
              end: Number.isFinite(endRaw) ? endRaw : start,
              allDay,
              location: e.location ?? null,
              calendar: cal.title,
              color: cal.color,
              source: 'google',
              eventId: eventKey('google', c.id, e.id),
              calendarId: cal.id,
              editable: cal.writable,
            });
          }
          page = res.nextPageToken;
          if (!page) break;
        }
      } catch (e) {
        // One calendar that won't read (shared and since removed, say) doesn't hide the rest.
        if (e instanceof GrantExpired) throw e;
      }
    }),
  );
  return { calendars, events };
}

type MCalendar = { id: string; name?: string; hexColor?: string; canEdit?: boolean; isDefaultCalendar?: boolean };
type MTime = { dateTime?: string; timeZone?: string };
type MEvent = { id: string; subject?: string; start?: MTime; end?: MTime; isAllDay?: boolean; isCancelled?: boolean; location?: { displayName?: string }; responseStatus?: { response?: string } };

/** Graph times come back in UTC (we ask for it) without a zone marker; all-day ones are dates. */
const graphTime = (t: MTime | undefined, allDay: boolean) => (!t?.dateTime ? NaN : allDay ? localDay(t.dateTime) : Date.parse(`${t.dateTime.slice(0, 19)}Z`));

async function loadMicrosoft(from: Date, to: Date, hidden: Set<string>, email: string): Promise<RemoteLoad> {
  const list = await getJson<{ value?: MCalendar[] }>('microsoft', `${GRAPH}/me/calendars?$select=id,name,hexColor,canEdit,isDefaultCalendar&$top=50`);
  const cals = list.value ?? [];
  const calendars: RemoteCalendar[] = cals.map((c) => ({
    id: calendarKey('microsoft', c.id),
    title: c.name || 'Outlook',
    color: c.hexColor || undefined,
    source: email,
    writable: Boolean(c.canEdit),
    primary: Boolean(c.isDefaultCalendar),
    provider: 'microsoft',
  }));
  const events: CalEvent[] = [];
  await Promise.all(
    cals.slice(0, 25).map(async (c, i) => {
      const cal = calendars[i];
      if (hidden.has(cal.id)) return;
      const q = new URLSearchParams({
        startDateTime: from.toISOString(),
        endDateTime: to.toISOString(),
        $select: 'id,subject,start,end,isAllDay,isCancelled,location,responseStatus',
        $orderby: 'start/dateTime',
        $top: '250',
      });
      let url: string | undefined = `${GRAPH}/me/calendars/${enc(c.id)}/calendarView?${q}`;
      try {
        for (let n = 0; n < 4 && url; n++) {
          const res: { value?: MEvent[]; '@odata.nextLink'?: string } = await getJson('microsoft', url, { Prefer: 'outlook.timezone="UTC"' });
          for (const e of res.value ?? []) {
            if (e.isCancelled || e.responseStatus?.response === 'declined') continue;
            const allDay = Boolean(e.isAllDay);
            const start = graphTime(e.start, allDay);
            const end = graphTime(e.end, allDay);
            if (!Number.isFinite(start)) continue;
            events.push({
              id: `microsoft:${enc(c.id)}:${enc(e.id)}@${start}`,
              title: e.subject?.trim() || 'Busy',
              start,
              end: Number.isFinite(end) ? end : start,
              allDay,
              location: e.location?.displayName || null,
              calendar: cal.title,
              color: cal.color,
              source: 'microsoft',
              eventId: eventKey('microsoft', c.id, e.id),
              calendarId: cal.id,
              editable: cal.writable,
            });
          }
          url = res['@odata.nextLink'];
        }
      } catch (e) {
        if (e instanceof GrantExpired) throw e;
      }
    }),
  );
  return { calendars, events };
}

/**
 * Calendars and events of one connected account between two times. Throws GrantExpired when the
 * sign-in is gone (the caller disconnects it) and CalendarApiError or a network error otherwise.
 * `hidden` holds calendar ids they switched off: those are listed but their events aren't fetched.
 */
export async function loadRemote(p: CalendarProvider, from: Date, to: Date, hidden: Set<string>): Promise<RemoteLoad> {
  const email = useCalendarAccounts.getState().accounts[p] ?? calendarProviderName(p);
  try {
    return await (p === 'google' ? loadGoogle(from, to, hidden, email) : loadMicrosoft(from, to, hidden, email));
  } catch (e) {
    // Reading the calendar list is refused outright: access was taken away.
    if (e instanceof CalendarApiError && e.status === 403) throw new GrantExpired(`Reconnect ${calendarProviderName(p)} in Settings.`);
    throw e;
  }
}

// ---------- writing ----------

export type RemoteEventInput = { title: string; start: Date; end: Date; allDay?: boolean; notes?: string; location?: string };
export type RemotePatch = { title?: string; start?: Date; end?: Date; notes?: string };

const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
/** UTC wall time without a zone marker, the way Graph wants it alongside timeZone: 'UTC'. */
const graphUtc = (d: Date) => ({ dateTime: d.toISOString().slice(0, 19), timeZone: 'UTC' });
const graphDay = (d: Date) => ({ dateTime: `${toDateKey(d)}T00:00:00`, timeZone: 'UTC' });

/** Adds an event to a connected calendar (a `google:`/`microsoft:` calendar id). Returns the new event's id. */
export async function createRemoteEvent(calendarId: string, e: RemoteEventInput): Promise<string> {
  const { provider: p, calendar } = parseId(calendarId);
  if (p === 'google') {
    const body = {
      summary: e.title,
      ...(e.notes ? { description: e.notes } : {}),
      ...(e.location ? { location: e.location } : {}),
      start: e.allDay ? { date: toDateKey(e.start) } : { dateTime: e.start.toISOString(), timeZone: zone() },
      end: e.allDay ? { date: toDateKey(e.end) } : { dateTime: e.end.toISOString(), timeZone: zone() },
    };
    const res = await send('google', 'POST', `${GOOGLE}/calendars/${enc(calendar)}/events`, body);
    const made = (await res.json()) as { id: string };
    return eventKey('google', calendar, made.id);
  }
  const body = {
    subject: e.title,
    ...(e.notes ? { body: { contentType: 'text', content: e.notes } } : {}),
    ...(e.location ? { location: { displayName: e.location } } : {}),
    isAllDay: Boolean(e.allDay),
    start: e.allDay ? graphDay(e.start) : graphUtc(e.start),
    end: e.allDay ? graphDay(e.end) : graphUtc(e.end),
  };
  const res = await send('microsoft', 'POST', `${GRAPH}/me/calendars/${enc(calendar)}/events`, body);
  const made = (await res.json()) as { id: string };
  return eventKey('microsoft', calendar, made.id);
}

/** Renames or moves an event. A new start or end makes it a timed event. */
export async function updateRemoteEvent(eventId: string, patch: RemotePatch): Promise<void> {
  const { provider: p, calendar, event } = parseId(eventId);
  if (p === 'google') {
    const time = (d: Date) => ({ dateTime: d.toISOString(), timeZone: zone(), date: null });
    await send('google', 'PATCH', `${GOOGLE}/calendars/${enc(calendar)}/events/${enc(event)}`, {
      ...(patch.title !== undefined ? { summary: patch.title } : {}),
      ...(patch.notes !== undefined ? { description: patch.notes } : {}),
      ...(patch.start ? { start: time(patch.start) } : {}),
      ...(patch.end ? { end: time(patch.end) } : {}),
    });
    return;
  }
  await send('microsoft', 'PATCH', `${GRAPH}/me/events/${enc(event)}`, {
    ...(patch.title !== undefined ? { subject: patch.title } : {}),
    ...(patch.notes !== undefined ? { body: { contentType: 'text', content: patch.notes } } : {}),
    ...(patch.start || patch.end ? { isAllDay: false } : {}),
    ...(patch.start ? { start: graphUtc(patch.start) } : {}),
    ...(patch.end ? { end: graphUtc(patch.end) } : {}),
  });
}

export async function deleteRemoteEvent(eventId: string): Promise<void> {
  const { provider: p, calendar, event } = parseId(eventId);
  if (p === 'google') await send('google', 'DELETE', `${GOOGLE}/calendars/${enc(calendar)}/events/${enc(event)}`);
  else await send('microsoft', 'DELETE', `${GRAPH}/me/events/${enc(event)}`);
}
