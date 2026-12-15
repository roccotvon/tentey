import * as Notifications from 'expo-notifications';
import { router, type Href } from 'expo-router';
import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';

import { noteTodos } from '@/domain/blocks';
import type { Block, CalEvent } from '@/domain/types';
import { toDateKey } from '@/lib/time';
import { notesOn, useNotes } from '@/state/notes';
import { useSettings } from '@/state/settings';
import { toast } from '@/state/ui';

/**
 * Smart notifications, all local (nothing leaves the phone to send them):
 *
 *   meet:<event>   two minutes before a meeting on your calendar, so Tentey is listening when it starts
 *   note:<id>      when Tentey has finished writing a note (a toast instead if you're in the app)
 *   todo:<block>   at an action item's due time (9am on the day when only a day was said)
 *   digest         6pm: how many notes today and what's still open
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
type Kind = 'meeting' | 'note' | 'todo' | 'digest' | 'team';

if (!web) {
  Notifications.setNotificationHandler({
    handleNotification: async (n) => {
      // In the app, a finished note shows as a toast (see noteReady); everything else still banners.
      const data = n.request.content.data as { kind?: Kind; url?: string } | undefined;
      // A team message for the chat that's already open shows up in the chat itself, not as a banner.
      const inThatChat = data?.kind === 'team' && Boolean(data.url) && currentPath() === data.url;
      const show = data?.kind !== 'note' && !inThatChat;
      return { shouldShowBanner: show, shouldShowList: show, shouldPlaySound: data?.kind === 'team' && show, shouldSetBadge: false };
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
