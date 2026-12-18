import { readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, screen, shell } from 'electron';

import { AiError, ask, chatCall, transcribe, writeNotes } from './ai';
import { makePdf, openPdf, pdfPages, pdfThumb, saveChatFile } from './chatFiles';
import { deleteDoc, exportFile, getDoc, listDocs, saveDoc } from './docs';
import { gcalConnect, gcalDisconnect, gcalEvents, gcalStatus } from './gcal';
import { fileName, makeFile, writeAll } from './docFiles';
import { readXlsx } from './xlsxRead';
import { gmailConnect, gmailDisconnect, gmailSend, gmailStatus } from './gmail';
import { googleScheme, handleGoogleLink } from './google';
import { listenForAuth } from './auth-callback';
import { allowSystemAudio, createNotetaker, type NotetakerPrefs } from './notetaker';
import { secure } from './secure';

const isMac = process.platform === 'darwin';
// Windows gets its own edge-to-edge icon for the taskbar; the Mac uses the rounded tile with room around it.
const ICON_FILE = process.platform === 'win32' ? 'icon.ico' : 'icon.png';
const ICON = app.isPackaged ? join(process.resourcesPath, ICON_FILE) : join(__dirname, '../../build', ICON_FILE);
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
let notetaker: ReturnType<typeof createNotetaker> | null = null;
let quitting = false;
/** Opened by the system at sign-in: start in the tray, ready for a meeting, without a window. */
const startHidden = process.argv.includes('--background');

/**
 * Sign-in comes back through a tentey:// link, the same one the iPhone app uses, so the browser hands
 * straight back to the app (no page on this computer). Development builds, which Windows can't open
 * by link, use a small return page on 127.0.0.1 instead.
 */
const LINK_SIGN_IN = app.isPackaged;
const AUTH_LINK = 'tentey://auth-callback';
if (LINK_SIGN_IN) app.setAsDefaultProtocolClient('tentey');
// Google's answer for Calendar and Gmail comes back through the iPhone client's own link.
if (googleScheme()) app.setAsDefaultProtocolClient(googleScheme());

const bringForward = () => {
  if (!main) return;
  if (main.isMinimized()) main.restore();
  main.show();
  main.focus();
};
/** A tentey:// link the system opened us with: pass a sign-in result to the page. */
let pendingLink: string | null = null;
function openLink(link: string | undefined) {
  if (link && handleGoogleLink(link)) return bringForward();
  if (!link?.startsWith('tentey://')) return;
  const url = new URL(link);
  // An invite: tentey.com/join/<code> offers "Open in Tentey", which is tentey://join/<code>.
  if (url.host === 'join') {
    const code = url.pathname.replace(/^\/+/, '').split('/')[0] ?? '';
    if (!/^[A-Za-z0-9]{4,40}$/.test(code)) return bringForward();
    if (!main) {
      pendingLink = link;
      return;
    }
    main.webContents.send('nav:go', `join:${code}`);
    return bringForward();
  }
  if (url.host !== 'auth-callback') return;
  const code = url.searchParams.get('code') ?? undefined;
  const error = url.searchParams.get('error_description') ?? url.searchParams.get('error') ?? undefined;
  if (!main) {
    pendingLink = link;
    return;
  }
  main.webContents.send('auth:callback', code ? { code } : { error: error || 'Sign-in was cancelled.' });
  bringForward();
}
const linkIn = (argv: string[]) => argv.find((a) => a.startsWith('tentey://') || (!!googleScheme() && a.toLowerCase().startsWith(`${googleScheme().toLowerCase()}:`)));

// One copy at a time; opening it again (or a tentey:// link, on Windows) brings the window forward.
if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', (_e, argv) => {
  bringForward();
  openLink(linkIn(argv));
});
// On the Mac, links arrive as an event.
app.on('open-url', (e, link) => {
  e.preventDefault();
  openLink(link);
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
    // The page draws its own title bar. On the Mac, the system's traffic lights; on Windows the page
    // draws the minimise, maximise and close buttons itself, with Windows' hover highlights.
    titleBarStyle: 'hidden',
    ...(isMac ? { trafficLightPosition: { x: 18, y: 16 } } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      // Keep compiled code between launches, so the second launch onward starts faster.
      v8CacheOptions: 'bypassHeatCheck',
      // Notes keep recording with the window closed to the tray, so the page never slows down.
      backgroundThrottling: false,
    },
  });
  // Windows: the taskbar button shows Tentey's own mark and relaunches the app (not a cached icon).
  if (process.platform === 'win32' && app.isPackaged) {
    main.setAppDetails({ appId: 'com.tentey.desktop', appIconPath: ICON, appIconIndex: 0, relaunchCommand: `"${process.execPath}"`, relaunchDisplayName: 'Tentey' });
  }
  const sendMax = () => main?.webContents.send('win:maximized', main.isMaximized());
  main.on('maximize', sendMax);
  main.on('unmaximize', sendMax);
  // A chat alert flashes the taskbar button until Tentey is in front again.
  main.on('focus', () => main?.flashFrame(false));
  main.once('ready-to-show', () => {
    if (b.maximized) main?.maximize();
    if (!startHidden) main?.show();
  });
  // Closing the window keeps Tentey in the tray, so it can take notes when a meeting starts.
  main.on('close', (e) => {
    if (quitting) return;
    e.preventDefault();
    main?.hide();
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

// The page's own window buttons (Windows and Linux).
ipcMain.on('win:minimize', () => main?.minimize());
ipcMain.on('win:toggle-max', () => (main?.isMaximized() ? main.unmaximize() : main?.maximize()));
ipcMain.on('win:close', () => main?.close());
ipcMain.handle('win:is-maximized', () => main?.isMaximized() ?? false);
ipcMain.handle('secure:get', (_e, key: string) => secure.get(key));
ipcMain.handle('secure:set', (_e, key: string, value: string) => secure.set(key, value));
ipcMain.handle('secure:remove', (_e, key: string) => secure.remove(key));
// Google, Microsoft and GitHub sign-in: start the local return page, open the provider in the
// browser, and bring the window back with the one-time code when the browser returns.
ipcMain.handle('auth:redirect', async () => {
  if (LINK_SIGN_IN) return AUTH_LINK;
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
// Which sign-in methods Supabase is set up for (Apple needs extra setup to work in a browser), so
// the sign-in screen only offers ones that work. Asked once per launch.
let providers: Promise<string[]> | null = null;
ipcMain.handle('auth:providers', () => {
  const base = (import.meta.env.VITE_SUPABASE_URL ?? '').replace(/\/+$/, '');
  providers ??= Promise.all(
    ['google', 'apple', 'azure', 'github'].map(async (p) => {
      try {
        const r = await fetch(`${base}/auth/v1/authorize?provider=${p}&redirect_to=${encodeURIComponent(AUTH_LINK)}`, {
          redirect: 'manual',
          signal: AbortSignal.timeout(6000),
        });
        return r.status >= 300 && r.status < 400 ? p : null;
      } catch {
        return 'unknown';
      }
    }),
  ).then((list) => (list.includes('unknown') ? ['google', 'azure', 'github'] : (list.filter(Boolean) as string[])));
  providers.then((l) => l.length === 0 && (providers = null)).catch(() => (providers = null));
  return providers;
});
ipcMain.handle('auth:open', (_e, url: string) => {
  // Only the project's own sign-in address (Supabase's, or auth.tentey.com once it serves it).
  const base = (import.meta.env.VITE_SUPABASE_URL ?? '').replace(/\/+$/, '');
  if (base && url.startsWith(`${base}/auth/v1/authorize?`)) void shell.openExternal(url);
});
// The background note-taker: settings, what the page is doing, and the AI calls it needs.
ipcMain.handle('notes:prefs', () => notetaker?.prefs());
ipcMain.handle('notes:set-prefs', (_e, p: Partial<NotetakerPrefs>) => notetaker?.update(p));
ipcMain.handle('notes:meeting', () => notetaker?.meeting());
ipcMain.handle('notes:ask-mic', () => notetaker?.askMic() ?? true);
ipcMain.on('notes:recording', (_e, on: boolean, info?: { app?: string }) => notetaker?.setRecording(on, info));
ipcMain.on('notes:ready', (_e, title: string) => notetaker?.notesReady(title));
ipcMain.on('notes:failed', (_e, message: string) => notetaker?.notesFailed(message));
ipcMain.on('notes:nothing', () => notetaker?.notesNothing());
ipcMain.on('popup:choose', (_e, choice: string) =>
  notetaker?.popupChoice(choice === 'take' || choice === 'join' || choice === 'always' || choice === 'stop' || choice === 'open' ? choice : 'dismiss'),
);
const aiCall = async <T>(work: () => Promise<T>) => {
  try {
    return { ok: true as const, value: await work() };
  } catch (e) {
    return { ok: false as const, status: e instanceof AiError ? e.status : 0, code: e instanceof AiError ? e.code : undefined, message: e instanceof Error ? e.message : 'Failed' };
  }
};
ipcMain.handle('ai:transcribe', (_e, audio: ArrayBuffer, mime: string, token: string) => aiCall(() => transcribe(audio, mime, token)));
ipcMain.handle('ai:ask', (e, id: string, body: unknown, token: string) =>
  aiCall(() => ask(body, token, (soFar) => !e.sender.isDestroyed() && e.sender.send('ai:ask-text', { id, text: soFar }))),
);
ipcMain.handle('ai:notes', (_e, body: unknown, token: string) => aiCall(() => writeNotes(body, token, (p) => notetaker?.notesProgress(p))));
const gcalCall = async <T>(work: () => Promise<T>) => {
  try {
    return { ok: true as const, value: await work() };
  } catch (e) {
    return { ok: false as const, code: (e as { code?: string }).code, message: e instanceof Error ? e.message : 'Failed' };
  }
};
ipcMain.handle('gcal:status', () => gcalStatus());
ipcMain.handle('gcal:connect', (_e, hint?: string) =>
  gcalCall(() => gcalConnect(typeof hint === 'string' ? hint : undefined)).finally(() => notetaker?.calendarChanged()),
);
ipcMain.handle('gcal:disconnect', () => gcalCall(() => gcalDisconnect()).finally(() => notetaker?.calendarChanged()));
ipcMain.handle('gcal:events', (_e, from: number, to: number) => gcalCall(() => gcalEvents(Number(from), Number(to))));
ipcMain.handle('gmail:status', () => gmailStatus());
ipcMain.handle('gmail:connect', (_e, hint?: string) => gcalCall(() => gmailConnect(typeof hint === 'string' ? hint : undefined)));
ipcMain.handle('gmail:disconnect', () => gcalCall(() => gmailDisconnect()));
type Attach = { format: string; name: string; payload: unknown };
ipcMain.handle('gmail:send', (_e, mail: { to: string[]; cc?: string[]; subject: string; body: string; attach?: Attach[] }) =>
  gcalCall(async () => {
    // A doc going out by email: built into its file here, then attached.
    const attachments = [];
    for (const a of (Array.isArray(mail?.attach) ? mail.attach : []).slice(0, 10)) {
      const made = await makeFile(String(a?.format), String(a?.name ?? 'Untitled'), a?.payload);
      if (made) attachments.push({ filename: `${fileName(String(a?.name ?? ''))}.${made.ext}`, mime: made.mime, data: made.data });
    }
    return gmailSend({ to: (mail?.to ?? []).map(String), cc: (mail?.cc ?? []).map(String), subject: String(mail?.subject ?? ''), body: String(mail?.body ?? ''), attachments });
  }),
);
ipcMain.handle('chat:call', (_e, path: unknown, body: unknown, token: string) =>
  aiCall(() => chatCall(path === 'agent' ? 'agent' : 'notify', body, token)),
);
ipcMain.handle('clipboard:read', () => clipboard.readText());
ipcMain.handle('clipboard:write', (_e, text: unknown) => clipboard.writeText(String(text ?? '').slice(0, 1_000_000)));
ipcMain.on('alerts:show', (_e, a: unknown) => {
  const x = (a ?? {}) as Record<string, unknown>;
  const text = (v: unknown, max: number) => String(v ?? '').slice(0, max);
  const go = text(x.go, 200);
  if (!x.tag || !x.title) return;
  notetaker?.alert({ tag: text(x.tag, 120), title: text(x.title, 120), body: text(x.body, 300), go: /^(chat:|chats$|account$)/.test(go) ? go : 'chats', sound: x.sound === true, attention: x.attention === true });
});
ipcMain.on('alerts:clear', (_e, tag: unknown) => notetaker?.clearAlert(String(tag ?? '')));
// The count of things for you: a number on the taskbar button (Windows), the Dock (Mac) or the launcher (Linux), and in the tray's tooltip.
ipcMain.on('alerts:badge', (_e, count: unknown, image: unknown) => {
  const n = Math.max(0, Math.min(9999, Math.floor(Number(count) || 0)));
  notetaker?.setUnread(n);
  if (process.platform === 'win32') {
    const img = typeof image === 'string' && image.startsWith('data:image/png;base64,') ? nativeImage.createFromDataURL(image) : null;
    main?.setOverlayIcon(img && !img.isEmpty() ? img : null, n ? `${n} for you` : img ? 'Unread messages' : '');
  } else if (isMac) {
    app.dock?.setBadge(n ? String(n) : typeof image === 'string' ? '•' : '');
  } else app.setBadgeCount(n);
});
ipcMain.on('system:notify', (_e, title: unknown, body: unknown, go: unknown) =>
  notetaker?.notify(String(title ?? '').slice(0, 120), String(body ?? '').slice(0, 300), typeof go === 'string' ? go : undefined),
);
// Files in chats: a PDF's page count, a note or doc made into a PDF, and opening or saving what was sent.
const bytes = (v: unknown) => (v instanceof Uint8Array ? v : v instanceof ArrayBuffer ? new Uint8Array(v) : new Uint8Array());
ipcMain.handle('files:pages', (_e, data: unknown) => pdfPages(bytes(data)));
ipcMain.handle('files:thumb', (_e, data: unknown) => pdfThumb(bytes(data)));
ipcMain.handle('files:make-pdf', (_e, title: unknown, html: unknown) => makePdf(String(title ?? 'Untitled'), String(html ?? '')));
ipcMain.handle('files:open-pdf', (e, name: unknown, data: unknown) => openPdf(BrowserWindow.fromWebContents(e.sender), String(name ?? 'Document.pdf'), bytes(data)));
ipcMain.handle('files:save', (e, name: unknown, data: unknown) => saveChatFile(BrowserWindow.fromWebContents(e.sender), String(name ?? 'File'), bytes(data)));
// Docs: kept on this computer; exports go wherever you choose.
ipcMain.handle('docs:list', () => listDocs());
ipcMain.handle('docs:get', (_e, id: string) => getDoc(String(id)));
ipcMain.handle('docs:save', (_e, doc: { id: string }) => saveDoc(doc));
ipcMain.handle('docs:delete', (_e, id: string) => deleteDoc(String(id)));
ipcMain.handle('docs:export', async (e, format: string, name: string, payload: unknown) => {
  const title = String(name ?? 'Untitled');
  const made = await makeFile(String(format), title, payload);
  return made ? exportFile(BrowserWindow.fromWebContents(e.sender), title, made.ext, made.data) : false;
});
/** Several docs at once (what Tentey wrote, say): pick a folder, and each is saved into it. */
ipcMain.handle('docs:exportAll', async (e, items: unknown) => {
  if (!Array.isArray(items) || !items.length) return 0;
  const win = BrowserWindow.fromWebContents(e.sender);
  const opts = { title: 'Choose a folder for the files', defaultPath: app.getPath('documents'), properties: ['openDirectory' as const, 'createDirectory' as const] };
  const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
  if (r.canceled || !r.filePaths[0]) return 0;
  const n = await writeAll(r.filePaths[0], items as { format: string; name: string; payload: unknown }[]);
  if (n) void shell.openPath(r.filePaths[0]);
  return n;
});
/** Opens an Excel workbook or a CSV file you pick, for Docs to turn into sheets. */
ipcMain.handle('docs:import', async (e) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const opts = { properties: ['openFile' as const], filters: [{ name: 'Spreadsheets', extensions: ['xlsx', 'xlsm', 'csv', 'tsv', 'txt'] }] };
  const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
  const file = r.filePaths[0];
  if (r.canceled || !file) return null;
  const name = basename(file).replace(/\.[^.]+$/, '');
  try {
    const buf = readFileSync(file);
    if (buf.length > 40 * 1024 * 1024) return { error: 'That file is over 40 MB, too big to open here.' };
    if (/\.xls[xm]$/i.test(file)) return { name, kind: 'xlsx', sheets: readXlsx(buf) };
    return { name, kind: /\.tsv$/i.test(file) ? 'tsv' : 'csv', text: buf.toString('utf8').replace(/^\uFEFF/, '') };
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Couldn’t read that file.' };
  }
});
ipcMain.handle('system:info', () => ({ platform: process.platform, version: app.getVersion() }));
ipcMain.on('system:open', (_e, url: string) => {
  if (/^https:\/\//.test(url)) void shell.openExternal(url);
});

// Development runs get their own id, so Windows never ties the installed app's taskbar button to
// the development build's icon.
const APP_ID = app.isPackaged ? 'com.tentey.desktop' : 'com.tentey.desktop.dev';
app.setAppUserModelId(APP_ID);
app.on('before-quit', () => {
  quitting = true;
});
void app.whenReady().then(() => {
  // No default menu: its shortcuts (Ctrl+R reloads, Ctrl+- zooms) would take keys Docs and the
  // spreadsheet use. The Mac keeps its standard app and Edit menus so copy and paste work.
  Menu.setApplicationMenu(isMac ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]) : null);
  allowSystemAudio();
  createWindow();
  notetaker = createNotetaker(() => main, ICON);
  notetaker.startTray();
  // `--try-popup` shows the call card without a call, to check it.
  if (process.argv.includes('--try-popup')) setTimeout(() => notetaker?.showPopup('Discord'), 1500);
  if (process.argv.includes('--try-pill')) setTimeout(() => notetaker?.setRecording(true, { app: 'Google Meet' }), 1500);
  // Opened by a sign-in or invite link while Tentey wasn't running: hand it over once the page is listening.
  pendingLink ??= linkIn(process.argv) ?? null;
  if (pendingLink && main) {
    const link = pendingLink;
    pendingLink = null;
    main.webContents.once('did-finish-load', () => setTimeout(() => openLink(link), 800));
  }
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
    else main?.show();
  });
});
// The window hides rather than closes; Tentey quits from the tray or the app menu.
app.on('window-all-closed', () => {
  if (!isMac && quitting) app.quit();
});
