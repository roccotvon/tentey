import * as Notifications from 'expo-notifications';
import { router, type Href } from 'expo-router';
import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';

import { noteTodos } from '@/domain/blocks';
import type { Block, CalEvent } from '@/domain/types';
import { toDateKey } from '@/lib/time';
import { dueOn, notesOn, useNotes } from '@/state/notes';
import { useSettings } from '@/state/settings';
import { toast } from '@/state/ui';

/**
 * Smart notifications, all local (nothing leaves the phone to send them):
 *
 *   meet:<event>   two minutes before a meeting on your calendar, so Tentey is listening when it starts
 *   note:<id>      when Tentey has finished writing a note (a toast instead if you're in the app)
 *   todo:<block>   at an action item's due time (9am on the day when only a day was said)
 *   digest         6pm: how many notes today and what's still open
 *   smart:brief    8am: the day's meetings and what's due (and overdue)
 *   smart:prep     10 minutes before a meeting you've had before: what was said and what's still open
 *   smart:place    30 minutes before an event with a real place, so there's time to get there
 *
 *
 * Team messages and agent replies arrive as remote pushes from Tentey's server (see push.ts) and
 * carry data.url too. Every one carries the screen it opens in data.url.
 */

const web = Platform.OS === 'web';

/** The screen on top right now, kept by the root layout so a push for the open chat stays quiet. */
let path = '';
export const setCurrentPath = (p: string) => {
  path = p;
};
const currentPath = () => path;
type Kind = 'meeting' | 'note' | 'todo' | 'digest' | 'team' | 'dm' | 'smart';

if (!web) {
  Notifications.setNotificationHandler({
    handleNotification: async (n) => {
      // In the app, a finished note shows as a toast (see noteReady); everything else still banners.
      const data = n.request.content.data as { kind?: Kind; url?: string } | undefined;
      // A team message for the chat that's already open shows up in the chat itself, not as a banner.
      const inThatChat = (data?.kind === 'team' || data?.kind === 'dm') && Boolean(data.url) && currentPath() === data.url;
      const show = data?.kind !== 'note' && !inThatChat;
      return { shouldShowBanner: show, shouldShowList: show, shouldPlaySound: (data?.kind === 'team' || data?.kind === 'dm') && show, shouldSetBadge: false };
    },
  });
}

export async function notifyPermission(ask: boolean): Promise<'granted' | 'denied' | 'undetermined'> {
  if (web) return 'denied';
  try {
    const cur = await Notifications.getPermissionsAsync();
    // The lint resolver can't see this re-exported enum; tsc checks it.
    // eslint-disable-next-line import/namespace
    if (cur.granted || cur.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL) return 'granted';
    if (!ask) return cur.canAskAgain ? 'undetermined' : 'denied';
    const res = await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowSound: true, allowBadge: false } });
    return res.granted ? 'granted' : 'denied';
  } catch {
    return 'denied';
  }
}

async function allowed(): Promise<boolean> {
  return (await notifyPermission(false)) === 'granted';
}

async function schedule(identifier: string, kind: Kind, title: string, body: string, url: string, at: Date | null) {
  await Notifications.scheduleNotificationAsync({
    identifier,
    content: { title, body, data: { kind, url }, sound: kind === 'meeting' ? 'default' : undefined, interruptionLevel: kind === 'meeting' ? 'timeSensitive' : 'active' },
    trigger: at ? { type: Notifications.SchedulableTriggerInputTypes.DATE, date: at } : null,
  });
}

async function cancelPrefix(prefix: string) {
  const all = await Notifications.getAllScheduledNotificationsAsync();
  await Promise.all(all.filter((n) => n.identifier.startsWith(prefix)).map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier)));
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * Recording stopped while Tentey was in the background (a phone call or another app took the
 * microphone). iOS won't let Tentey restart the mic from the background, so say so right away:
 * one tap brings Tentey forward and it picks up where it left off.
 */
export function recordingPaused() {
  if (web) return;
  void schedule('rec:paused', 'note', 'Tentey paused recording', 'Another app is using the microphone. Tap to keep taking notes.', '/home', null).catch(() => {});
}

/** A note just finished writing: tell them, set its reminders, and refresh tonight's digest. */
export function noteReady(id: string) {
  if (web) return;
  void (async () => {
    const note = useNotes.getState().notes.find((n) => n.id === id);
    if (!note) return;
    const { notify } = useSettings.getState();
    const todos = noteTodos(note).filter((t) => !t.done);
    const body = note.summary || (todos.length ? `${plural(todos.length, 'action item')} for you` : 'Tap to read your notes');
    if (notify.notes) {
      if (AppState.currentState === 'active') toast(`Notes ready: ${note.title}`, { tone: 'done' });
      else if (await allowed()) await schedule(`note:${id}`, 'note', note.title, body, `/note/${id}`, null);
    }
    for (const t of todos) await remindTodo(id, t);
    await scheduleDigest();
    await syncSmartAlerts();
  })().catch(() => {});
}

/** When an action item is due: its time, or 9am on the day. Past times are skipped. */
function dueAt(due: string): Date | null {
  const [y, m, d] = due.slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return null;
  const [hh, mm] = due.length > 10 ? due.slice(11, 16).split(':').map(Number) : [9, 0];
  const at = new Date(y, m - 1, d, hh, mm);
  return at.getTime() > Date.now() + 60_000 ? at : null;
}

export async function remindTodo(noteId: string, todo: Block) {
  if (web || !todo.due || todo.done || !useSettings.getState().notify.reminders) return;
  const at = dueAt(todo.due);
  if (!at || !(await allowed())) return;
  const note = useNotes.getState().notes.find((n) => n.id === noteId);
  await schedule(`todo:${todo.id}`, 'todo', todo.text, note ? `From ${note.title}` : 'Action item', `/note/${noteId}`, at);
}

export async function cancelTodo(blockId: string) {
  if (web) return;
  await Notifications.cancelScheduledNotificationAsync(`todo:${blockId}`).catch(() => {});
}

/** 6pm: today in one line. Rescheduled after every note so the numbers are current. */
export async function scheduleDigest() {
  if (web || !useSettings.getState().notify.digest || !(await allowed())) return;
  const at = new Date();
  at.setHours(18, 0, 0, 0);
  if (at.getTime() < Date.now()) return;
  const today = notesOn(useNotes.getState().notes, toDateKey(new Date())).filter((n) => n.status === 'ready');
  if (!today.length) return;
  const open = today.reduce((k, n) => k + noteTodos(n).filter((t) => !t.done).length, 0);
  const body = `${plural(today.length, 'note')} today${open ? ` · ${plural(open, 'open action item')}` : ''}. Tap for your recap.`;
  await schedule('digest', 'digest', 'Your day in notes', body, '/', at);
}

/**
 * Two minutes before each meeting in the next day and a half. Called whenever the calendar loads;
 * clears the old set first so moved or deleted meetings don't ping.
 */
export async function syncMeetingNudges(events: CalEvent[]) {
  if (web) return;
  try {
    await cancelPrefix('meet:');
    const { notify, alwaysOn } = useSettings.getState();
    if (!notify.meetings || !(await allowed())) return;
    const now = Date.now();
    const soon = events
      .filter((e) => !e.allDay && e.start - 2 * 60_000 > now + 30_000 && e.start < now + 36 * 3600_000)
      .sort((a, b) => a.start - b.start);
    const seen = new Set<string>();
    for (const e of soon) {
      if (seen.has(e.id) || seen.size >= 20) continue;
      seen.add(e.id);
      const body = alwaysOn ? 'Tentey is listening and will take the notes.' : 'Tap to have Tentey take the notes.';
      await schedule(`meet:${e.id}`.slice(0, 200), 'meeting', `${e.title} starts in 2 min`, body, '/?listen=1', new Date(e.start - 2 * 60_000));
    }
  } catch {}
  await syncSmartAlerts(events);
}

/** The calendar's events from its last load, so a new note can refresh the alerts without reloading it. */
let lastEvents: CalEvent[] = [];
const clock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
/** A place you go to, not a video link, a phone number or "Zoom". */
const isPlace = (loc: string) => loc.trim().length > 2 && !/https?:|www\.|zoom|google meet|meet\.google|\bteams\b|webex|skype|facetime|discord|slack|\bphone\b|\bcall\b|^\+?[\d\s().-]{7,}$/i.test(loc);

/**
 * The smart alerts (see the list at the top). Rebuilt from scratch on every calendar load and every
 * new note, so a moved meeting or a ticked action item never sends a stale one.
 */
export async function syncSmartAlerts(events?: CalEvent[]) {
  if (web) return;
  if (events) lastEvents = events;
  try {
    await cancelPrefix('smart:');
    if (useSettings.getState().notify.smart === false || !(await allowed())) return;
    const now = Date.now();
    const notes = useNotes.getState().notes.filter((n) => n.status === 'ready');
    const timed = lastEvents.filter((e) => !e.allDay).sort((a, b) => a.start - b.start);

    // 8am brief: today's if it's not 8 yet, otherwise tomorrow's.
    const at = new Date();
    at.setHours(8, 0, 0, 0);
    if (at.getTime() <= now + 60_000) at.setDate(at.getDate() + 1);
    const day = toDateKey(at);
    const meetings = timed.filter((e) => toDateKey(new Date(e.start)) === day);
    const due = dueOn(notes, day, true).filter((d) => !d.todo.done);
    const overdue = due.filter((d) => d.todo.due!.slice(0, 10) < day).length;
    if (meetings.length || due.length) {
      const parts = [
        meetings.length ? `${plural(meetings.length, 'meeting')}, first at ${clock(meetings[0].start)}` : 'No meetings',
        due.length - overdue ? `${plural(due.length - overdue, 'thing')} due` : '',
        overdue ? `${overdue} overdue` : '',
      ].filter(Boolean);
      const first = due[0]?.todo.text;
      await schedule('smart:brief', 'smart', 'Your day', `${parts.join(' · ')}.${first ? ` First up: ${first}` : ''}`, '/schedule', at);
    }

    // Before a meeting you've had before: what was said last time and what's still open.
    let preps = 0;
    for (const e of timed) {
      if (preps >= 10) break;
      const when = e.start - 10 * 60_000;
      if (when < now + 30_000 || e.start > now + 36 * 3600_000) continue;
      const last = notes
        .filter((n) => n.startedAt < e.start - 3600_000 && (same(n.eventTitle ?? '', e.title) || same(n.title, e.title)))
        .sort((a, b) => b.startedAt - a.startedAt)[0];
      if (!last) continue;
      const open = noteTodos(last).filter((x) => !x.done);
      const said = last.summary ? last.summary.slice(0, 120) : '';
      const body = [said, open.length ? `${plural(open.length, 'open item')}: ${open[0].text}${open.length > 1 ? '…' : ''}` : ''].filter(Boolean).join(' ');
      if (!body) continue;
      const on = new Date(last.startedAt).toLocaleDateString([], { month: 'short', day: 'numeric' });
      await schedule(`smart:prep:${e.id}`.slice(0, 200), 'smart', `Before ${e.title} · last time, ${on}`, body, `/note/${last.id}`, new Date(when));
      preps++;
    }

    // An event somewhere you have to get to.
    let places = 0;
    for (const e of timed) {
      if (places >= 5) break;
      const when = e.start - 30 * 60_000;
      if (!e.location || !isPlace(e.location) || when < now + 30_000 || e.start > now + 36 * 3600_000) continue;
      await schedule(`smart:place:${e.id}`.slice(0, 200), 'smart', `${e.title} at ${clock(e.start)}`, `At ${e.location.trim()}. 30 minutes to get there.`, `/event?id=${encodeURIComponent(e.id)}`, new Date(when));
      places++;
    }
  } catch {}
}

function useRouteTappedNotification() {
  const last = Notifications.useLastNotificationResponse();
  useEffect(() => {
    if (!last || last.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
    const url = (last.notification.request.content.data as { url?: string } | undefined)?.url;
    if (url) router.push(url as Href);
    void Notifications.clearLastNotificationResponseAsync().catch(() => {});
  }, [last]);
}

/**
 * Opens the screen a tapped notification points at. Mount once, in the root layout.
 * Web has no notification responses (the call throws), so there it's a no-op; the choice is fixed per platform.
 */
export const useNotificationRouting: () => void = web ? () => {} : useRouteTappedNotification;
