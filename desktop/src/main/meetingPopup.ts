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

export type Brief = { title: string; start: number; end: number; people: string[] } | null;
const LINGER_MS = 60_000;

export function createMeetingPopup(icon: string) {
  let win: BrowserWindow | null = null;
  let timer: NodeJS.Timeout | undefined;

  const close = () => {
    clearTimeout(timer);
    if (win && !win.isDestroyed()) win.destroy();
    win = null;
  };

  const show = (meetingApp: string, brief: Brief = null) => {
    close();
    const { workArea } = screen.getPrimaryDisplay();
    win = new BrowserWindow({
      width: W,
      height: brief ? H_BRIEF : H,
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
    const query: Record<string, string> = { app: meetingApp };
    if (brief) Object.assign(query, { title: brief.title, start: String(brief.start), end: String(brief.end), people: brief.people.slice(0, 4).join('|') });
    if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) void win.loadURL(`${process.env.ELECTRON_RENDERER_URL}/popup.html?${new URLSearchParams(query)}`);
    else void win.loadFile(join(__dirname, '../renderer/popup.html'), { query });
    win.once('ready-to-show', () => win?.showInactive());
    timer = setTimeout(close, LINGER_MS);
  };

  /**
   * While Tentey takes notes: a small pill in the same corner with a live timer and Stop, so it's
   * always clear something is recording. It stays until the notes stop.
   */
  const showRecording = (meetingApp: string, since: number) => {
    close();
    const { workArea } = screen.getPrimaryDisplay();
    const w = 300;
    const h = 76;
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
      title: 'Tentey is taking notes',
      icon,
      webPreferences: { preload: join(__dirname, '../preload/index.js'), sandbox: false, contextIsolation: true },
    });
    win.setAlwaysOnTop(true, 'screen-saver');
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    const query = { mode: 'rec', app: meetingApp, since: String(since) };
    if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) void win.loadURL(`${process.env.ELECTRON_RENDERER_URL}/popup.html?${new URLSearchParams(query)}`);
    else void win.loadFile(join(__dirname, '../renderer/popup.html'), { query });
    win.once('ready-to-show', () => win?.showInactive());
  };

  return { show, showRecording, close, isOpen: () => !!win && !win.isDestroyed() };
}
