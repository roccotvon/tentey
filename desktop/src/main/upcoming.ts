import { powerMonitor } from 'electron';

import { gcalEvents, gcalStatus, type GEvent } from './gcal';

/**
 * Meetings about to start, from Google Calendar, the way Granola does it: a minute before a real
 * meeting, a card in the corner says what it is, who's in it and where, with Join and Take notes.
 *
 * Not everything on a calendar is a meeting. A card comes up only for an event that:
 * - has a time (not all day) and isn't marked free,
 * - you haven't declined,
 * - and has someone else in it or a call link (a "Focus" or "Lunch" block you made for yourself
 *   has neither, so it stays quiet).
 * Each one is told apart: a video call names its app (Zoom, Google Meet, Teams, Webex), a meeting
 * in a room says where, and a phone call says so.
 */

export type Soon = {
  id: string;
  title: string;
  start: number;
  end: number;
  people: string[];
  /** Video, in a room, or by phone. */
  kind: 'video' | 'room' | 'phone';
  /** "Zoom", "Google Meet", "Teams", "Webex", "Video call"; the room; or "Phone". */
  where: string;
  join: string | null;
};

const CALL = /https?:\/\/(?:[\w-]+\.)?(?:zoom\.us\/(?:j|my|w)\/|meet\.google\.com\/|teams\.microsoft\.com\/l\/meetup-join|teams\.live\.com\/meet|[\w-]+\.webex\.com\/|whereby\.com\/|around\.co\/|meet\.jit\.si\/|app\.gather\.town\/)[^\s<>"')]*/i;

function appOf(url: string): string {
  if (/zoom\.us/i.test(url)) return 'Zoom';
  if (/meet\.google\.com/i.test(url)) return 'Google Meet';
  if (/teams\.(microsoft|live)\.com/i.test(url)) return 'Teams';
  if (/webex\.com/i.test(url)) return 'Webex';
  return 'Video call';
}

/** A meeting worth a card, told apart by how you join it; null for anything that isn't one. */
export function asMeeting(e: GEvent): Soon | null {
  if (e.allDay || e.free) return null;
  const me = e.guests?.find((g) => g.you);
  if (me?.reply === 'declined') return null;
  const join = e.join ?? CALL.exec(e.location ?? '')?.[0] ?? CALL.exec(e.notes ?? '')?.[0] ?? null;
  const others = (e.guests ?? []).filter((g) => !g.you).length || (e.people?.length ?? 0);
  if (!join && !others) return null;
  const base = { id: e.id, title: e.title, start: e.start, end: e.end, people: e.people ?? [] };
  if (join) return { ...base, kind: 'video', where: appOf(join), join };
  const loc = (e.location ?? '').trim();
  if (/^(tel:|\+?\d[\d\s().-]{6,}$)/i.test(loc) || /\bphone\b/i.test(loc)) return { ...base, kind: 'phone', where: 'Phone', join: null };
  return { ...base, kind: 'room', where: loc.split(',')[0]!.slice(0, 48) || 'In person', join: null };
}

/**
 * Keeps the next few hours of meetings, and calls `onSoon` `lead()` minutes before each one starts
 * (once per meeting and start time, so a moved meeting is announced at its new time). `lead`
 * returning 0 turns it off. Returns the calendar's meeting now, instantly, for the call card.
 */
export function watchUpcoming(onSoon: (m: Soon) => void, lead: () => number) {
  let events: Soon[] = [];
  const timers = new Map<string, NodeJS.Timeout>();
  const told = new Set<string>();
  let fetching = false;

  const plan = () => {
    for (const t of timers.values()) clearTimeout(t);
    timers.clear();
    const ahead = lead() * 60_000;
    if (!ahead) return;
    const now = Date.now();
    for (const m of events) {
      const tag = `${m.id}@${m.start}`;
      if (told.has(tag)) continue;
      const at = m.start - ahead;
      // Woke up or opened late: still worth a card until a couple of minutes in.
      if (m.start + 2 * 60_000 < now) continue;
      timers.set(
        tag,
        setTimeout(() => {
          timers.delete(tag);
          if (told.has(tag)) return;
          told.add(tag);
          onSoon(m);
        }, Math.max(0, at - now)),
      );
    }
  };

  const refresh = async () => {
    if (fetching || !gcalStatus().email) return;
    fetching = true;
    try {
      const now = Date.now();
      events = (await gcalEvents(now - 60 * 60_000, now + 4 * 3_600_000)).map(asMeeting).filter((m): m is Soon => !!m);
      plan();
    } catch {
      // Offline or signed out of Google: try again at the next refresh.
    } finally {
      fetching = false;
    }
  };

  void refresh();
  const every = setInterval(() => void refresh(), 4 * 60_000);
  const woke = () => void refresh();
  powerMonitor.on('resume', woke);
  powerMonitor.on('unlock-screen', woke);

  return {
    refresh,
    replan: plan,
    /** The meeting on now or starting in the next 15 minutes, from what's already loaded (no waiting on the network). */
    now(): Soon | null {
      const t = Date.now();
      const on = events.filter((m) => m.start <= t + 15 * 60_000 && m.end > t);
      on.sort((a, b) => Math.abs(a.start - t) - Math.abs(b.start - t));
      return on[0] ?? null;
    },
    stop() {
      clearInterval(every);
      for (const x of timers.values()) clearTimeout(x);
      powerMonitor.off('resume', woke);
      powerMonitor.off('unlock-screen', woke);
    },
  };
}
