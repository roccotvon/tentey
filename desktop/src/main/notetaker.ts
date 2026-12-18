import { appendFileSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { app, type BrowserWindow, desktopCapturer, Menu, nativeImage, Notification, session, shell, systemPreferences, Tray } from 'electron';

import { createMeetingPopup } from './meetingPopup';
import { gcalNow } from './gcal';
import { type MeetingState, watchMeetings } from './meetings';
import { type Soon, watchUpcoming } from './upcoming';

/**
 * The background note-taker. Tentey stays in the tray when its window is closed, watches for a
 * meeting to start (see meetings.ts), and asks in a small card whether to take notes of it (see
 * meetingPopup.ts). On a yes it tells the page to start taking notes; the page records,
 * transcribes as it goes and writes the notes when the meeting ends. A notification says so each
 * time, and the tray shows it's on, so recording is never silent.
 */

/** `remind`: minutes before a calendar meeting that its card comes up (0 is off). */
export type NotetakerPrefs = { autoNotes: boolean; autoStart: boolean; openAtLogin: boolean; remind: number };
// Open at login by default: the card can only ask about a call while Tentey is running.
const DEFAULTS: NotetakerPrefs = { autoNotes: true, autoStart: false, openAtLogin: true, remind: 1 };

/**
 * What the note-taker did and why, kept in notes.log next to the app's settings (no audio, no
 * words from the call), so a card that went away or notes that didn't start can be explained.
 */
export function noteLog(line: string) {
  try {
    const f = join(app.getPath('userData'), 'notes.log');
    const size = (() => {
      try {
        return statSync(f).size;
      } catch {
        return 0;
      }
    })();
    if (size > 512 * 1024) writeFileSync(f, '');
    appendFileSync(f, `${new Date().toISOString()} ${line}\n`);
  } catch {
    // Logging never gets in the way.
  }
}
const file = () => join(app.getPath('userData'), 'notetaker.json');

export function loadPrefs(): NotetakerPrefs {
  try {
    return { ...DEFAULTS, ...(JSON.parse(readFileSync(file(), 'utf8')) as Partial<NotetakerPrefs>) };
  } catch {
    return { ...DEFAULTS };
  }
}
function savePrefs(p: NotetakerPrefs) {
  try {
    writeFileSync(file(), JSON.stringify(p));
  } catch {
    // Not worth bothering anyone over.
  }
}

/**
 * The screen the call's sound is taken with (Windows hands over its sound alongside a screen).
 * Looked up when a call starts, so saying yes doesn't wait for it; no thumbnails are drawn.
 */
let screenFound: { at: number; source: Promise<Electron.DesktopCapturerSource | undefined> } | null = null;
export function screenSource() {
  if (!screenFound || Date.now() - screenFound.at > 60_000) {
    const source = desktopCapturer
      .getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } })
      .then((s) => s[0])
      .catch(() => undefined);
    screenFound = { at: Date.now(), source };
    void source.then((s) => {
      if (!s) screenFound = null;
    });
  }
  return screenFound.source;
}

/** Lets the page hear the computer's own sound (the other people in the call) alongside the mic. */
export function allowSystemAudio() {
  session.defaultSession.setDisplayMediaRequestHandler(
    (_request, callback) => {
      void screenSource()
        .then((source) => callback(source ? { video: source, audio: 'loopback' } : {}))
        .catch(() => callback({}));
    },
    { useSystemPicker: false },
  );
  // Only Tentey's own page may record (the window never shows other sites). Its system sound comes
  // with a screen video track it stops at once; it never asks for the camera.
  session.defaultSession.setPermissionRequestHandler((wc, permission, callback) => {
    const own = /^(file:|http:\/\/localhost:)/.test(wc.getURL());
    if (permission === 'media' || permission === 'display-capture') return callback(own);
    callback(permission === 'notifications' || permission === 'clipboard-sanitized-write');
  });
}

export function createNotetaker(getWindow: () => BrowserWindow | null, icon: string) {
  let prefs = loadPrefs();
  let meeting: MeetingState = { active: false, app: '' };
  let recording = false;
  let failedAt = 0;
  /** When they last said Not now, and to which app: a rejoin moments later doesn't ask again. */
  let declined = { at: 0, app: '' };
  let tray: Tray | null = null;
  const popup = createMeetingPopup(icon);
  // Installed copies start quietly in the tray at login (unless turned off in Account).
  if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: prefs.openAtLogin, args: ['--background'] });

  const show = () => {
    const w = getWindow();
    if (!w) return;
    if (w.isMinimized()) w.restore();
    w.show();
    w.focus();
  };
  const send = (channel: string, payload?: unknown) => getWindow()?.webContents.send(channel, payload);
  const notify = (title: string, body: string, opts: { go?: string; sound?: boolean } = {}) => {
    if (!Notification.isSupported()) return;
    const n = new Notification({ title, body, icon, silent: !opts.sound });
    n.on('click', () => {
      show();
      if (opts.go) send('nav:go', opts.go);
    });
    n.show();
  };

  /** Chat alerts on screen, by chat: a new one from the same chat replaces the last, and reading the chat takes it away. */
  const alerts = new Map<string, Notification>();
  let unread = 0;

  const refreshTray = () => {
    if (!tray) return;
    tray.setToolTip(recording ? 'Tentey · Taking notes' : unread ? `Tentey · ${unread} for you` : 'Tentey');
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: recording ? 'Taking notes…' : meeting.active ? `In a meeting on ${meeting.app}` : 'No meeting right now', enabled: false },
        recording ? { label: 'Stop taking notes', click: () => send('notes:stop') } : { label: 'Take notes now', click: () => send('notes:start', { app: meeting.app || 'Tentey', auto: false }) },
        { type: 'separator' },
        {
          label: 'Ask to take notes when a call starts',
          type: 'checkbox',
          checked: prefs.autoNotes,
          click: (item) => update({ autoNotes: item.checked }),
        },
        {
          label: 'Start notes by itself when a call starts',
          type: 'checkbox',
          checked: prefs.autoStart,
          click: (item) => update({ autoStart: item.checked }),
        },
        { label: 'Open Tentey', click: show },
        { type: 'separator' },
        { label: 'Quit Tentey', click: () => app.quit() },
      ]),
    );
  };

  const update = (p: Partial<NotetakerPrefs>) => {
    if (p.remind !== undefined) p = { ...p, remind: [0, 1, 5, 10].includes(Number(p.remind)) ? Number(p.remind) : 1 };
    prefs = { ...prefs, ...p };
    savePrefs(prefs);
    if (p.openAtLogin !== undefined) app.setLoginItemSettings({ openAtLogin: prefs.openAtLogin, args: ['--background'] });
    if (p.remind !== undefined) upcoming.replan();
    refreshTray();
    send('notes:prefs', prefs);
    return prefs;
  };

  const startTray = () => {
    // Windows picks the tray size from the .ico itself; elsewhere, scale the tile down.
    const img = process.platform === 'win32' ? nativeImage.createFromPath(icon) : nativeImage.createFromPath(icon).resize({ width: 16, height: 16 });
    tray = new Tray(img);
    tray.on('click', show);
    refreshTray();
  };

  /** The calendar meeting the card is about (when it came from the calendar), and one you said Not now to. */
  let soon: Soon | null = null;
  let passed: { id: string; until: number } | null = null;
  const upcoming = watchUpcoming((m) => {
    noteLog(`soon ${m.kind} ${m.where} in ${Math.round((m.start - Date.now()) / 1000)}s`);
    const when = m.start - Date.now() > 50_000 ? `Starts in ${Math.round((m.start - Date.now()) / 60_000)} min` : m.start > Date.now() ? 'Starting now' : 'Started';
    // Already taking notes of another meeting: a plain notification, so the pill stays put.
    if (recording) return notify(`${m.title}`, `${when} · ${m.where}`, { go: 'schedule', sound: true });
    soon = m;
    // The card stays until a few minutes into the meeting.
    const linger = Math.min(10 * 60_000, Math.max(60_000, m.start + 5 * 60_000 - Date.now()));
    popup.show(m.where, { title: m.title, start: m.start, end: m.end, people: m.people }, { kind: m.kind, where: m.where, join: !!m.join }, linger);
  }, () => prefs.remind);

  const stopWatching = watchMeetings((s) => {
    meeting = s;
    noteLog(`meeting ${s.active ? 'on' : 'off'} ${s.app}${s.again ? ' again' : ''}`);
    refreshTray();
    if (s.active && !recording) void screenSource();
    // A call started. If they chose to, notes start by themselves (the pill shows they're on);
    // otherwise a card asks. Either way it stops when the call ends.
    if (s.active && prefs.autoStart && !recording) {
      popup.close();
      send('notes:start', { app: s.app, auto: true });
    } else if (
      s.active &&
      prefs.autoNotes &&
      !recording &&
      !popup.isOpen() &&
      !(s.again && s.app === declined.app && Date.now() - declined.at < 30_000) &&
      // Said Not now to this meeting's card a minute ago: joining it doesn't ask again.
      !(passed && Date.now() < passed.until)
    ) {
      // The card says which meeting this is from the calendar already loaded, so it comes up at
      // once. Only before the calendar has loaded does it wait, and never more than a moment.
      const known = upcoming.now();
      const brief = known ? Promise.resolve(known) : Promise.race([gcalNow().catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), 300))]);
      void brief.then((e) => {
        if (!meeting.active || recording || popup.isOpen()) return;
        soon = null;
        popup.show(s.app, e ? { title: e.title, start: e.start, end: e.end, people: e.people ?? [] } : null);
        noteLog(`card ${s.app}${e ? ' with calendar' : ''}`);
      });
    }
    else if (!s.active) {
      popup.close();
      if (recording) send('notes:meeting-ended');
    }
  });

  return {
    startTray,
    /** A notification from the page (a new message), which opens the right place when clicked. */
    notify(title: string, body: string, go?: string) {
      notify(title, body, { go, sound: true });
    },
    /** A chat alert from the page. Things for you (not team chat) make a sound and flash the taskbar button until Tentey is in front. */
    alert(a: { tag: string; title: string; body: string; go: string; sound: boolean; attention: boolean }) {
      if (!Notification.isSupported()) return;
      alerts.get(a.tag)?.close();
      const n = new Notification({ title: a.title, body: a.body, icon, silent: !a.sound });
      n.on('click', () => {
        alerts.delete(a.tag);
        show();
        send('nav:go', a.go);
      });
      n.on('close', () => alerts.get(a.tag) === n && alerts.delete(a.tag));
      alerts.set(a.tag, n);
      n.show();
      const w = getWindow();
      if (a.attention && w && !w.isFocused()) w.flashFrame(true);
    },
    clearAlert(tag: string) {
      alerts.get(tag)?.close();
      alerts.delete(tag);
    },
    setUnread(n: number) {
      if (n === unread) return;
      unread = n;
      refreshTray();
    },
    prefs: () => prefs,
    update,
    meeting: () => meeting,
    /** The page reports what it's doing, so the tray and notifications match. */
    setRecording(on: boolean, info: { app?: string; title?: string; error?: string } = {}) {
      const was = recording;
      recording = on;
      // Something must clearly be running while Tentey records: the pill with a timer and Stop.
      noteLog(`recording ${on ? 'on' : 'off'}${info.app ? ` ${info.app}` : ''}`);
      if (on && !was) popup.showRecording(info.app && info.app !== 'Tentey' ? info.app : meeting.app || soon?.where || 'Tentey', Date.now());
      // Stopped: the pill stays and says the notes are being written, then that they're saved.
      else if (!on && was) popup.status({ kind: 'saving' });
      else if (!on) popup.close();
      refreshTray();
      if (on && !was) notify('Tentey is taking notes', `${info.app && info.app !== 'Tentey' ? `Meeting on ${info.app}. ` : ''}Let everyone know. Stop any time from the tray.`);
    },
    /** The note as it's being written: its title and summary fill the pill. */
    notesProgress(p: { title: string; summary: string }) {
      if (popup.isStatus()) popup.status({ kind: 'saving', title: p.title.slice(0, 120), summary: p.summary.slice(0, 300) });
    },
    notesReady(title: string) {
      // The pill says it (with Open); a notification on top would be the same news twice.
      if (popup.isStatus()) popup.status({ kind: 'saved', title });
      else notify('Your notes are saved', title || 'Open Tentey to read them.');
    },
    /** Nobody was heard, so there was nothing to write up. */
    notesNothing() {
      if (popup.isStatus()) popup.status({ kind: 'nothing' });
    },
    notesFailed(message: string) {
      failedAt = Date.now();
      noteLog(`failed: ${message}`);
      notify('Couldn’t take notes', message);
      // After a recording, or when Take notes was just pressed, the pill says why with a way into
      // Tentey, instead of going away.
      if (popup.isStatus() || popup.isRec()) return void popup.status({ kind: 'failed', message });
      if (!recording) popup.close();
      // They asked for notes and something's in the way (signing in, the AI switch): show where to fix it.
      show();
    },
    /** The card's answer. */
    popupChoice(choice: 'take' | 'join' | 'always' | 'dismiss' | 'stop' | 'open') {
      noteLog(`choice ${choice}${soon ? ' (calendar)' : ''}`);
      const appName = meeting.app || soon?.where || 'Tentey';
      if (choice === 'always') {
        // Every call from now on starts notes by itself; this one too.
        update({ autoStart: true });
        choice = 'take';
      }
      if (choice === 'join') {
        if (soon?.join && /^https:\/\//.test(soon.join)) void shell.openExternal(soon.join);
        choice = 'take';
      }
      if (choice === 'dismiss' && soon) passed = { id: soon.id, until: soon.end };
      if (choice === 'stop') return void send('notes:stop');
      if (choice === 'open') {
        popup.close();
        show();
        return void send('nav:go', 'notes');
      }
      if (choice === 'dismiss') declined = { at: Date.now(), app: meeting.app };
      // On Take notes the card has already become the recording pill, so something answers at
      // once; the page gets the microphone and the call's sound behind it.
      if (!(choice === 'take' && !recording && popup.cardToRecording())) popup.close();
      if (choice !== 'take') soon = null;
      if (choice === 'take' && !recording) {
        send('notes:start', { app: appName, auto: true });
        // Never fail quietly: if recording hasn't started in a few seconds (signed out, the page
        // still loading), say so and open Tentey where it can be fixed.
        setTimeout(() => {
          if (recording || Date.now() - failedAt < 10_000) return;
          noteLog('start timed out');
          const why = 'It couldn’t start. Open Tentey and switch on Record a meeting.';
          if (popup.isRec()) popup.status({ kind: 'failed', message: why });
          else popup.close();
          notify('Tentey isn’t taking notes', why);
          show();
        }, 8000);
      }
    },
    /** For trying the card without a call (the tray's "Take notes now" stays as it was). */
    showPopup(appName = 'Discord') {
      popup.show(appName);
    },
    /** On a Mac the microphone needs the person's OK once. */
    async askMic(): Promise<boolean> {
      if (process.platform !== 'darwin') return true;
      return systemPreferences.askForMediaAccess('microphone');
    },
    /** Calendar connected or disconnected, or the reminder time changed: look again. */
    calendarChanged() {
      void upcoming.refresh();
    },
    dispose() {
      upcoming.stop();
      stopWatching();
      popup.close();
      tray?.destroy();
    },
  };
}
