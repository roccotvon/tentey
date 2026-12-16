import { join } from 'node:path';
import { app, BrowserWindow, screen } from 'electron';

/**
 * The small card in the top corner that asks, when a call starts, whether to take notes of it.
 * It sits above other windows but never takes focus, so it doesn't interrupt the call, and it
 * goes away by itself if nobody answers.
 */
const W = 372;
const H = 152;
const LINGER_MS = 60_000;

export function createMeetingPopup(icon: string) {
  let win: BrowserWindow | null = null;
  let timer: NodeJS.Timeout | undefined;

  const close = () => {
    clearTimeout(timer);
    if (win && !win.isDestroyed()) win.destroy();
    win = null;
  };

  const show = (meetingApp: string) => {
    close();
    const { workArea } = screen.getPrimaryDisplay();
    win = new BrowserWindow({
      width: W,
      height: H,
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
    const query = { app: meetingApp };
    if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) void win.loadURL(`${process.env.ELECTRON_RENDERER_URL}/popup.html?app=${encodeURIComponent(meetingApp)}`);
    else void win.loadFile(join(__dirname, '../renderer/popup.html'), { query });
    win.once('ready-to-show', () => win?.showInactive());
    timer = setTimeout(close, LINGER_MS);
  };

  return { show, close, isOpen: () => !!win && !win.isDestroyed() };
}
