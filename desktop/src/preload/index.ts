import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';

/** The little the page may ask of the app: the encrypted session store, opening links, and browser sign-in. */
const api = {
  platform: process.platform,
  secure: {
    getItem: (key: string): Promise<string | null> => ipcRenderer.invoke('secure:get', key),
    setItem: (key: string, value: string): Promise<void> => ipcRenderer.invoke('secure:set', key, value),
    removeItem: (key: string): Promise<void> => ipcRenderer.invoke('secure:remove', key),
  },
  open: (url: string) => ipcRenderer.send('system:open', url),
  auth: {
    /** Starts the local page sign-in returns to; null if it can't (the port is taken). */
    redirect: (): Promise<string | null> => ipcRenderer.invoke('auth:redirect'),
    openInBrowser: (url: string): Promise<void> => ipcRenderer.invoke('auth:open', url),
    onCallback: (fn: (r: { code?: string; error?: string }) => void) => {
      const listener = (_e: IpcRendererEvent, r: { code?: string; error?: string }) => fn(r);
      ipcRenderer.on('auth:callback', listener);
      return () => void ipcRenderer.removeListener('auth:callback', listener);
    },
  },
};

export type TenteyApi = typeof api;
contextBridge.exposeInMainWorld('tentey', api);
