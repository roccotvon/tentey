import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { app, BrowserWindow, ipcMain, screen, shell } from 'electron';

import { listenForAuth } from './auth-callback';
import { secure } from './secure';

const isMac = process.platform === 'darwin';
const ICON = app.isPackaged ? join(process.resourcesPath, 'icon.png') : join(__dirname, '../../build/icon.png');
// A separate profile for development and tests, so they never touch your real sign-in.
if (process.env.TENTEY_USER_DATA) app.setPath('userData', process.env.TENTEY_USER_DATA);
// For automated checks of a development build only.
if (!app.isPackaged && process.env.TENTEY_DEBUG_PORT) {
  app.commandLine.appendSwitch('remote-debugging-port', process.env.TENTEY_DEBUG_PORT);
  // Keep painting while other windows cover it, so checks can take screenshots in the background.
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
  app.commandLine.appendSwitch('disable-renderer-backgrounding');
}

let main: BrowserWindow | null = null;

// One copy at a time; opening it again brings the window forward.
if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => {
  if (!main) return;
  if (main.isMinimized()) main.restore();
  main.show();
  main.focus();
});

type Bounds = { x?: number; y?: number; width: number; height: number; maximized?: boolean };
const stateFile = () => join(app.getPath('userData'), 'window.json');

/** Reopen where it was, unless that spot is no longer on a screen. */
function savedBounds(): Bounds {
  const fallback = { width: 1240, height: 800 };
  try {
    const s = JSON.parse(readFileSync(stateFile(), 'utf8')) as Bounds;
    if (!(s.width > 0 && s.height > 0)) return fallback;
    const onScreen =
      s.x === undefined ||
      screen.getAllDisplays().some(({ workArea: a }) => s.x! < a.x + a.width - 100 && s.x! + s.width > a.x + 100 && s.y! >= a.y - 20 && s.y! < a.y + a.height - 100);
    return onScreen ? s : { width: s.width, height: s.height, maximized: s.maximized };
  } catch {
    return fallback;
  }
}

function createWindow() {
  const b = savedBounds();
  main = new BrowserWindow({
    ...b,
    minWidth: 900,
    minHeight: 600,
    show: false,
    title: 'Tentey',
    backgroundColor: '#FFFFFF',
    icon: ICON,
    // The page draws its own title bar; Windows keeps its minimise, maximise and close buttons.
    titleBarStyle: 'hidden',
    ...(isMac ? { trafficLightPosition: { x: 18, y: 16 } } : { titleBarOverlay: { color: '#00000000', symbolColor: '#111110', height: 44 } }),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      // Keep compiled code between launches, so the second launch onward starts faster.
      v8CacheOptions: 'bypassHeatCheck',
      // Development checks drive the window while it's covered; keep it painting for them.
      backgroundThrottling: !(process.env.TENTEY_DEBUG_PORT && !app.isPackaged),
    },
  });
  main.once('ready-to-show', () => {
    if (b.maximized) main?.maximize();
    main?.show();
  });

  let timer: NodeJS.Timeout | undefined;
  const save = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!main || main.isDestroyed() || main.isMinimized() || main.isFullScreen()) return;
      const maximized = main.isMaximized();
      try {
        writeFileSync(stateFile(), JSON.stringify({ ...(maximized ? main.getNormalBounds() : main.getBounds()), maximized }));
      } catch {
        // Not worth bothering anyone over.
      }
    }, 400);
  };
  for (const ev of ['resize', 'move', 'maximize', 'unmaximize'] as const) main.on(ev as 'resize', save);

  // Links open in the browser, never inside the app.
  main.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  main.webContents.on('will-navigate', (e, url) => {
    if (url !== main?.webContents.getURL()) {
      e.preventDefault();
      if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    }
  });

  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) void main.loadURL(process.env.ELECTRON_RENDERER_URL);
  else void main.loadFile(join(__dirname, '../renderer/index.html'));
}

ipcMain.handle('secure:get', (_e, key: string) => secure.get(key));
ipcMain.handle('secure:set', (_e, key: string, value: string) => secure.set(key, value));
ipcMain.handle('secure:remove', (_e, key: string) => secure.remove(key));
// Google, Microsoft and GitHub sign-in: start the local return page, open the provider in the
// browser, and bring the window back with the one-time code when the browser returns.
ipcMain.handle('auth:redirect', async () => {
  try {
    return await listenForAuth((r) => {
      main?.webContents.send('auth:callback', r);
      if (main) {
        if (main.isMinimized()) main.restore();
        main.show();
        main.focus();
      }
    });
  } catch {
    return null;
  }
});
ipcMain.handle('auth:open', (_e, url: string) => {
  // Only the project's own Supabase sign-in address, never anything else.
  if (/^https:\/\/[a-z0-9-]+\.supabase\.co\/auth\/v1\/authorize\?/.test(url)) void shell.openExternal(url);
});
ipcMain.handle('system:info', () => ({ platform: process.platform, version: app.getVersion() }));
ipcMain.on('system:open', (_e, url: string) => {
  if (/^https:\/\//.test(url)) void shell.openExternal(url);
});

app.setAppUserModelId('xyz.tentey.desktop');
void app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});
app.on('window-all-closed', () => {
  if (!isMac) app.quit();
});
