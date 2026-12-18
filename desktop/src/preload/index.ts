import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';

export type NotetakerPrefs = { autoNotes: boolean; autoStart: boolean; openAtLogin: boolean; remind: number };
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
export type GcalResult<T> = { ok: true; value: T } | { ok: false; code?: string; message: string };
export type AiResult<T> = { ok: true; value: T } | { ok: false; status: number; code?: string; message: string };

/** The little the page may ask of the app: the encrypted session store, opening links, and browser sign-in. */
const api = {
  platform: process.platform,
  secure: {
    getItem: (key: string): Promise<string | null> => ipcRenderer.invoke('secure:get', key),
    setItem: (key: string, value: string): Promise<void> => ipcRenderer.invoke('secure:set', key, value),
    removeItem: (key: string): Promise<void> => ipcRenderer.invoke('secure:remove', key),
  },
  open: (url: string) => ipcRenderer.send('system:open', url),
  /** Plain-text clipboard (the spreadsheet's copy and paste, invite links). Done by the app itself: Electron no longer lets a page's preload touch the clipboard. */
  clipboard: {
    read: (): Promise<string> => ipcRenderer.invoke('clipboard:read'),
    write: (text: string): Promise<void> => ipcRenderer.invoke('clipboard:write', String(text)),
  },
  /** A system notification; clicking it opens Tentey on `go` (a sidebar page). */
  notify: (title: string, body: string, go?: string) => ipcRenderer.send('system:notify', title, body, go),
  /** Chat alerts: a notification that replaces the last one from the same chat, the taskbar's count, and clearing a chat you've read. */
  alerts: {
    show: (a: { tag: string; title: string; body: string; go: string; sound: boolean; attention: boolean }) => ipcRenderer.send('alerts:show', a),
    clear: (tag: string) => ipcRenderer.send('alerts:clear', tag),
    badge: (count: number, image: string | null) => ipcRenderer.send('alerts:badge', count, image),
  },
  onNav: (fn: (go: string) => void) => {
    const h = (_e: IpcRendererEvent, go: string) => fn(go);
    ipcRenderer.on('nav:go', h);
    return () => {
      ipcRenderer.removeListener('nav:go', h);
    };
  },
  /** The card that asks whether to take notes when a call starts. */
  popup: {
    choose: (choice: 'take' | 'join' | 'always' | 'dismiss' | 'stop' | 'open') => ipcRenderer.send('popup:choose', choice),
    /** How the notes are going after Stop: writing, saved, nothing heard, or a problem. */
    onStatus: (fn: (s: { kind: 'saving' | 'saved' | 'nothing' | 'failed'; title?: string; message?: string }) => void) => {
      const h = (_e: IpcRendererEvent, s: { kind: 'saving' | 'saved' | 'nothing' | 'failed'; title?: string; message?: string }) => fn(s);
      ipcRenderer.on('popup:status', h);
      return () => void ipcRenderer.removeListener('popup:status', h);
    },
  },
  win: {
    minimize: () => ipcRenderer.send('win:minimize'),
    toggleMax: () => ipcRenderer.send('win:toggle-max'),
    close: () => ipcRenderer.send('win:close'),
    isMaximized: (): Promise<boolean> => ipcRenderer.invoke('win:is-maximized'),
    onMaximized: (fn: (max: boolean) => void) => {
      const h = (_e: IpcRendererEvent, max: boolean) => fn(max);
      ipcRenderer.on('win:maximized', h);
      return () => {
        ipcRenderer.removeListener('win:maximized', h);
      };
    },
  },
  notes: {
    prefs: (): Promise<NotetakerPrefs> => ipcRenderer.invoke('notes:prefs'),
    setPrefs: (p: Partial<NotetakerPrefs>): Promise<NotetakerPrefs> => ipcRenderer.invoke('notes:set-prefs', p),
    meeting: (): Promise<{ active: boolean; app: string }> => ipcRenderer.invoke('notes:meeting'),
    askMic: (): Promise<boolean> => ipcRenderer.invoke('notes:ask-mic'),
    recording: (on: boolean, info?: { app?: string }) => ipcRenderer.send('notes:recording', on, info),
    ready: (title: string) => ipcRenderer.send('notes:ready', title),
    failed: (message: string) => ipcRenderer.send('notes:failed', message),
    nothing: () => ipcRenderer.send('notes:nothing'),
    transcribe: (audio: ArrayBuffer, mime: string, token: string): Promise<AiResult<{ text: string; turns: { speaker: number; text: string }[] }>> =>
      ipcRenderer.invoke('ai:transcribe', audio, mime, token),
    write: (body: unknown, token: string): Promise<AiResult<unknown>> => ipcRenderer.invoke('ai:notes', body, token),
    /** What the tray and the meeting watcher ask for: start, stop, the meeting ending, new settings. */
    on: (channel: 'notes:start' | 'notes:stop' | 'notes:meeting-ended' | 'notes:prefs', fn: (payload: unknown) => void) => {
      const listener = (_e: IpcRendererEvent, payload: unknown) => fn(payload);
      ipcRenderer.on(channel, listener);
      return () => void ipcRenderer.removeListener(channel, listener);
    },
  },
  ai: {
    /** Ask about your notes; `onText` hears the answer as it's written. Same server as the phone. */
    ask: (body: unknown, token: string, onText: (soFar: string) => void): Promise<AiResult<{ answer: string; cites: string[] }>> => {
      const id = Math.random().toString(36).slice(2);
      const listener = (_e: IpcRendererEvent, m: { id: string; text: string }) => m.id === id && onText(m.text);
      ipcRenderer.on('ai:ask-text', listener);
      return ipcRenderer.invoke('ai:ask', id, body, token).finally(() => ipcRenderer.removeListener('ai:ask-text', listener));
    },
  },
  /** Google Calendar on this computer, read-only. */
  gcal: {
    status: (): Promise<{ configured: boolean; email: string | null }> => ipcRenderer.invoke('gcal:status'),
    connect: (hint?: string): Promise<GcalResult<string>> => ipcRenderer.invoke('gcal:connect', hint),
    disconnect: (): Promise<GcalResult<void>> => ipcRenderer.invoke('gcal:disconnect'),
    events: (from: number, to: number): Promise<GcalResult<GEvent[]>> => ipcRenderer.invoke('gcal:events', from, to),
  },
  /** Docs on this computer, and exporting them. */
  docs: {
    list: (): Promise<{ id: string; kind: 'page' | 'sheet'; title: string; updatedAt: number }[]> => ipcRenderer.invoke('docs:list'),
    get: (id: string): Promise<unknown> => ipcRenderer.invoke('docs:get', id),
    save: (doc: { id: string }): Promise<void> => ipcRenderer.invoke('docs:save', doc),
    remove: (id: string): Promise<void> => ipcRenderer.invoke('docs:delete', id),
    /** Opens an .xlsx or .csv you pick: its sheets (cells, formulas, widths, looks), or the CSV's text. */
    importFile: (): Promise<
      | null
      | { error: string }
      | { name: string; kind: 'xlsx'; sheets: { name: string; cells: { r: number; c: number; v: string | number | boolean | null; f?: string; from?: { r: number; c: number }; st?: { b?: boolean; i?: boolean; u?: boolean; s?: boolean; fmt?: string; a?: 'l' | 'c' | 'r'; w?: boolean; bg?: string; fg?: string } }[]; widths: Record<number, number>; freeze?: number }[] }
      | { name: string; kind: 'csv' | 'tsv'; text: string }
    > => ipcRenderer.invoke('docs:import'),
    exportAs: (format: 'xlsx' | 'csv' | 'md' | 'pdf' | 'docx', name: string, payload: unknown): Promise<boolean> => ipcRenderer.invoke('docs:export', format, name, payload),
    exportAll: (items: { format: 'xlsx' | 'csv' | 'md' | 'pdf' | 'docx'; name: string; payload: unknown }[]): Promise<number> => ipcRenderer.invoke('docs:exportAll', items),
  },
  /** Sending email from your own Gmail (send-only). */
  /** Calls fn whenever Google Calendar or Gmail is connected, disconnected or needs connecting again. */
  onGoogleChanged: (fn: () => void) => {
    const h = () => fn();
    ipcRenderer.on('google:changed', h);
    return () => {
      ipcRenderer.removeListener('google:changed', h);
    };
  },
  gmail: {
    status: (): Promise<{ configured: boolean; email: string | null }> => ipcRenderer.invoke('gmail:status'),
    connect: (hint?: string): Promise<GcalResult<string>> => ipcRenderer.invoke('gmail:connect', hint),
    disconnect: (): Promise<GcalResult<void>> => ipcRenderer.invoke('gmail:disconnect'),
    send: (mail: { to: string[]; cc?: string[]; subject: string; body: string; attach?: { format: 'xlsx' | 'csv' | 'md' | 'pdf' | 'docx'; name: string; payload: unknown }[] }): Promise<GcalResult<void>> => ipcRenderer.invoke('gmail:send', mail),
  },
  /** Photos and PDFs in chats: the page moves the bytes; the app counts, makes, opens and saves. */
  files: {
    /** How many pages a PDF has, or null when it can't tell. */
    pages: (data: Uint8Array): Promise<number | null> => ipcRenderer.invoke('files:pages', data),
    /** A JPEG of a PDF's first page for its card, or null when it can't be drawn. */
    thumb: (data: Uint8Array): Promise<Uint8Array | null> => ipcRenderer.invoke('files:thumb', data),
    /** A note or doc page (its HTML) printed to a PDF. */
    makePdf: (title: string, html: string): Promise<{ data: Uint8Array; pages: number | null } | null> => ipcRenderer.invoke('files:make-pdf', title, html),
    /** Opens a PDF in the app's reader window. */
    openPdf: (name: string, data: Uint8Array): Promise<boolean> => ipcRenderer.invoke('files:open-pdf', name, data),
    /** Asks where to save a file, then writes it. False if they cancelled. */
    save: (name: string, data: Uint8Array): Promise<boolean> => ipcRenderer.invoke('files:save', name, data),
  },
  chat: {
    /** Calls an agent into a chat: its reply arrives as a new message. */
    agent: (body: unknown, token: string): Promise<AiResult<unknown>> => ipcRenderer.invoke('chat:call', 'agent', body, token),
    /** Tells the other people's phones about a new message. */
    notify: (body: unknown, token: string): Promise<AiResult<unknown>> => ipcRenderer.invoke('chat:call', 'notify', body, token),
  },
  auth: {
    /** Starts the local page sign-in returns to; null if it can't (the port is taken). */
    redirect: (): Promise<string | null> => ipcRenderer.invoke('auth:redirect'),
    openInBrowser: (url: string): Promise<void> => ipcRenderer.invoke('auth:open', url),
    /** The sign-in methods that work right now: google, apple, azure (Microsoft), github. */
    providers: (): Promise<string[]> => ipcRenderer.invoke('auth:providers'),
    onCallback: (fn: (r: { code?: string; error?: string }) => void) => {
      const listener = (_e: IpcRendererEvent, r: { code?: string; error?: string }) => fn(r);
      ipcRenderer.on('auth:callback', listener);
      return () => void ipcRenderer.removeListener('auth:callback', listener);
    },
  },
};

export type TenteyApi = typeof api;
contextBridge.exposeInMainWorld('tentey', api);
