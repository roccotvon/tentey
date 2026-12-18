import { join } from 'node:path';
import { app, BrowserWindow, screen } from 'electron';

/**
 * The small card in the top corner that asks, when a call starts, whether to take notes of it.
 * It sits above other windows but never takes focus, so it doesn't interrupt the call, and it
 * goes away by itself if nobody answers.
 */
const W = 372;
const H = 152;
/** Taller when it can say which meeting this is. */
const H_BRIEF = 176;
/** A meeting about to start also shows its countdown above the name. */
const H_SOON = 192;

export type Brief = { title: string; start: number; end: number; people: string[] } | null;
/** A meeting about to start, from the calendar: how you join it, and whether there's a link to open. */
export type SoonCard = { kind: 'video' | 'room' | 'phone'; where: string; join: boolean };
const LINGER_MS = 60_000;

/** What the pill says once the recording stops, in the same window, until it goes by itself. */
export type PillStatus = { kind: 'saving'; title?: string; summary?: string } | { kind: 'saved'; title: string } | { kind: 'nothing' } | { kind: 'failed'; message: string };
const STATUS_MS: Record<PillStatus['kind'], number> = { saving: 5 * 60_000, saved: 9000, nothing: 4500, failed: 15_000 };

type Rect = { x: number; y: number; width: number; height: number };

/** The same rectangle moved just enough to sit wholly inside the screen it's mostly on. */
function insideScreen(r: Rect): Rect {
  const { workArea: a } = screen.getDisplayMatching(r);
  const x = Math.min(Math.max(r.x, a.x), a.x + a.width - r.width);
  const y = Math.min(Math.max(r.y, a.y), a.y + a.height - r.height);
  return { ...r, x: Math.round(x), y: Math.round(y) };
}

/**
 * Dragging stops at the screen's edges, so the popup can never end up partly or wholly off it.
 * `size` is the size the window is meant to be: on scaled screens the size Windows reports back
 * is rounded up, and feeding it back in makes the window grow a pixel at every nudge.
 */
function keepOnScreen(win: BrowserWindow, size: () => { width: number; height: number }) {
  const fix = (r: Rect) => {
    const to = insideScreen({ x: r.x, y: r.y, ...size() });
    if (to.x === r.x && to.y === r.y) return false;
    win.setBounds(to);
    return true;
  };
  win.on('will-move', (e, next) => {
    if (fix(next)) e.preventDefault();
  });
  // A backstop for moves that will-move doesn't report, and for screens unplugged or resized.
  win.on('moved', () => fix(win.getBounds()));
  const refit = () => !win.isDestroyed() && fix(win.getBounds());
  screen.on('display-removed', refit);
  screen.on('display-metrics-changed', refit);
  win.once('closed', () => {
    screen.off('display-removed', refit);
    screen.off('display-metrics-changed', refit);
  });
}

export function createMeetingPopup(icon: string) {
  let win: BrowserWindow | null = null;
  let timer: NodeJS.Timeout | undefined;
  /** Whether the window up now is the question, the recording pill, or the pill after it stopped. */
  let mode: 'card' | 'rec' | 'status' | null = null;
  const PILL = { w: 330, h: 80 };
  let size = { width: W, height: H };

  const close = () => {
    clearTimeout(timer);
    if (win && !win.isDestroyed()) win.destroy();
    win = null;
    mode = null;
  };

  /**
   * The question card. For a call that just started it asks about that call; with `soon` it's a
   * meeting about to start, from the calendar. It stays up for `linger` ms (a line along its
   * bottom runs down meanwhile), then goes by itself.
   */
  const show = (meetingApp: string, brief: Brief = null, soon: SoonCard | null = null, linger = LINGER_MS) => {
    close();
    const { workArea } = screen.getPrimaryDisplay();
    const h = soon ? H_SOON : brief ? H_BRIEF : H;
    size = { width: W, height: h };
    win = new BrowserWindow({
      width: W,
      height: h,
      x: workArea.x + workArea.width - W - 8,
      y: workArea.y + 8,
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      focusable: false,
      show: false,
      hasShadow: false,
      alwaysOnTop: true,
      title: 'Tentey',
      icon,
      webPreferences: { preload: join(__dirname, '../preload/index.js'), sandbox: false, contextIsolation: true },
    });
    win.setAlwaysOnTop(true, 'screen-saver');
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    keepOnScreen(win, () => size);
    const query: Record<string, string> = { app: meetingApp, until: String(Date.now() + linger), linger: String(linger) };
    if (brief) Object.assign(query, { title: brief.title, start: String(brief.start), end: String(brief.end), people: brief.people.slice(0, 4).join('|') });
    if (soon) Object.assign(query, { mode: 'soon', kind: soon.kind, where: soon.where, join: soon.join ? '1' : '' });
    if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) void win.loadURL(`${process.env.ELECTRON_RENDERER_URL}/popup.html?${new URLSearchParams(query)}`);
    else void win.loadFile(join(__dirname, '../renderer/popup.html'), { query });
    win.once('ready-to-show', () => win?.showInactive());
    mode = 'card';
    timer = setTimeout(close, linger);
  };

  /** The card has just turned itself into the pill (on Take notes): fit the window to it. */
  const cardToRecording = () => {
    if (!win || win.isDestroyed() || mode !== 'card') return false;
    clearTimeout(timer);
    const { workArea } = screen.getPrimaryDisplay();
    size = { width: PILL.w, height: PILL.h };
    win.setBounds({ width: PILL.w, height: PILL.h, x: workArea.x + workArea.width - PILL.w - 8, y: workArea.y + 8 });
    win.setMovable(true);
    win.setTitle('Tentey is taking notes');
    mode = 'rec';
    return true;
  };

  /**
   * While Tentey takes notes: a small pill in the same corner with a live timer and Stop, so it's
   * always clear something is recording. It stays until the notes stop.
   */
  const showRecording = (meetingApp: string, since: number) => {
    if (mode === 'rec' && win && !win.isDestroyed()) return;
    openPill({ mode: 'rec', app: meetingApp, since: String(since) }, 'Tentey is taking notes');
    mode = 'rec';
  };

  /**
   * After Stop the pill stays where it is and says what's happening: writing the notes, then
   * saved (with Open), and goes by itself a few seconds later.
   */
  const status = (s: PillStatus) => {
    clearTimeout(timer);
    if (win && !win.isDestroyed() && (mode === 'rec' || mode === 'status')) win.webContents.send('popup:status', s);
    else openPill({ mode: 'status', status: JSON.stringify(s) }, 'Tentey');
    mode = 'status';
    win?.setTitle(s.kind === 'saving' ? 'Tentey is writing your notes' : 'Tentey');
    timer = setTimeout(close, STATUS_MS[s.kind]);
  };

  const openPill = (query: Record<string, string>, title: string) => {
    close();
    const { workArea } = screen.getPrimaryDisplay();
    const { w, h } = PILL;
    size = { width: w, height: h };
    win = new BrowserWindow({
      width: w,
      height: h,
      x: workArea.x + workArea.width - w - 8,
      y: workArea.y + 8,
      frame: false,
      transparent: true,
      resizable: false,
      movable: true,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      focusable: false,
      show: false,
      hasShadow: false,
      alwaysOnTop: true,
      title,
      icon,
      webPreferences: { preload: join(__dirname, '../preload/index.js'), sandbox: false, contextIsolation: true },
    });
    win.setAlwaysOnTop(true, 'screen-saver');
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    keepOnScreen(win, () => size);
    if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) void win.loadURL(`${process.env.ELECTRON_RENDERER_URL}/popup.html?${new URLSearchParams(query)}`);
    else void win.loadFile(join(__dirname, '../renderer/popup.html'), { query });
    win.once('ready-to-show', () => win?.showInactive());
  };

  return {
    show,
    cardToRecording,
    showRecording,
    status,
    close,
    isOpen: () => !!win && !win.isDestroyed(),
    /** The question card is up (not the recording pill or its status). */
    isCard: () => mode === 'card' && !!win && !win.isDestroyed(),
    /** The card turned into the recording pill (on Take notes) and recording hasn't started yet. */
    isRec: () => mode === 'rec' && !!win && !win.isDestroyed(),
    /** The pill is up saying how the notes went (rather than asking, or recording). */
    isStatus: () => mode === 'status' && !!win && !win.isDestroyed(),
  };
}
