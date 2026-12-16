import { googleAccess, googleConnect, googleDisconnect, googleEmail, googleStatus } from './google';

/**
 * Google Calendar on this computer, read-only. Sign-in and tokens are in google.ts; events are read
 * straight from Google and nothing about them is sent to Tentey's servers. Only the busy times go
 * to Find a time, and only if you share them, the same as on the phone.
 */
export type Guest = { name: string; email: string; you: boolean; organizer: boolean; reply: 'accepted' | 'declined' | 'tentative' | 'needsAction' };
export type GEvent = {
  id: string;
  title: string;
  start: number;
  end: number;
  allDay: boolean;
  calendar: string;
  color: string | null;
  location: string | null;
  free?: boolean;
  people?: string[];
  notes?: string | null;
  link?: string | null;
  join?: string | null;
  guests?: Guest[];
};

export const gcalStatus = () => googleStatus('calendar');
export const gcalConnect = (hint?: string) => googleConnect('calendar', hint);
export const gcalDisconnect = () => googleDisconnect('calendar');
const access = () => googleAccess('calendar');
const read = () => googleEmail('calendar');

async function api<T>(path: string, tok: string): Promise<T> {
  const res = await fetch(`https://www.googleapis.com/calendar/v3${path}`, { headers: { Authorization: `Bearer ${tok}` }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`Google Calendar returned ${res.status}`);
  return (await res.json()) as T;
}

type GCal = { id: string; summary?: string; backgroundColor?: string; selected?: boolean; accessRole?: string; primary?: boolean };
type GItem = {
  id: string;
  status?: string;
  summary?: string;
  description?: string;
  location?: string;
  transparency?: string;
  htmlLink?: string;
  hangoutLink?: string;
  conferenceData?: { entryPoints?: { entryPointType?: string; uri?: string }[] };
  organizer?: { email?: string; displayName?: string; self?: boolean };
  attendees?: { email?: string; displayName?: string; self?: boolean; resource?: boolean; organizer?: boolean; responseStatus?: string }[];
  start?: { date?: string; dateTime?: string };
  end?: { date?: string; dateTime?: string };
};

/** Google sends descriptions as light HTML; the detail card shows plain text. */
const plainText = (html: string) =>
  html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 4000);
/** The link to join the call: Meet, or the first video entry (Zoom and Teams add-ons). */
const joinLink = (e: GItem) => e.hangoutLink ?? e.conferenceData?.entryPoints?.find((p) => p.entryPointType === 'video')?.uri ?? null;

/** Your events between two times, from every calendar you show in Google Calendar. */
export async function gcalEvents(from: number, to: number): Promise<GEvent[]> {
  const tok = await access();
  const list = await api<{ items?: GCal[] }>('/users/me/calendarList?minAccessRole=freeBusyReader', tok);
  const cals = (list.items ?? []).filter((c) => c.selected !== false || c.primary);
  const q = new URLSearchParams({ timeMin: new Date(from).toISOString(), timeMax: new Date(to).toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: '250' });
  const per = await Promise.all(
    cals.map((c) =>
      api<{ items?: GItem[] }>(`/calendars/${encodeURIComponent(c.id)}/events?${q}`, tok)
        .then((r) => (r.items ?? []).map((e) => ({ e, c })))
        .catch(() => []),
    ),
  );
  const out: GEvent[] = [];
  for (const { e, c } of per.flat()) {
    if (e.status === 'cancelled' || !e.start || !e.end) continue;
    const allDay = !!e.start.date;
    const start = allDay ? new Date(`${e.start.date}T00:00:00`).getTime() : Date.parse(e.start.dateTime ?? '');
    const end = allDay ? new Date(`${e.end.date}T00:00:00`).getTime() : Date.parse(e.end.dateTime ?? '');
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
    out.push({
      id: `${c.id}:${e.id}`,
      title: e.summary?.trim() || '(No title)',
      start,
      end,
      allDay,
      calendar: c.summary ?? '',
      color: c.backgroundColor ?? null,
      location: e.location ?? null,
      ...(e.transparency === 'transparent' ? { free: true } : {}),
      people: (e.attendees ?? []).filter((a) => !a.self && !a.resource).map((a) => a.displayName?.trim() || (a.email ?? '').split('@')[0] || '').filter(Boolean),
      notes: e.description ? plainText(e.description) : null,
      link: e.htmlLink ?? null,
      join: joinLink(e),
      guests: (e.attendees ?? [])
        .filter((a) => !a.resource)
        .map((a) => ({ name: a.displayName?.trim() || '', email: a.email ?? '', you: !!a.self, organizer: !!a.organizer, reply: (a.responseStatus ?? 'needsAction') as Guest['reply'] })),
    });
  }
  return out.sort((a, b) => a.start - b.start);
}

/** The meeting on your calendar right now (or starting in the next 15 minutes), for the call card. */
export async function gcalNow(): Promise<GEvent | null> {
  if (!read()) return null;
  const now = Date.now();
  const all = await gcalEvents(now - 3 * 3_600_000, now + 30 * 60_000);
  const on = all.filter((e) => !e.allDay && !e.free && e.start <= now + 15 * 60_000 && e.end > now);
  on.sort((a, b) => Math.abs(a.start - now) - Math.abs(b.start - now));
  return on[0] ?? null;
}
