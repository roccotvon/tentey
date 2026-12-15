import { create } from 'zustand';

/**
 * Tentey's own popups, in place of the system alert, action sheet and text prompt. One at a time; a
 * new one waits for the open one to close. Plain data in, so the same calls can drive the desktop app.
 *
 *   alert('Delete this note?', 'It’s deleted everywhere.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress }])
 *   menu([{ label: 'Copy', onPress }], 'Note')
 *   const name = await prompt('Name the channel', { placeholder: 'design' })
 */

export type DialogButton = { text: string; onPress?: () => void; style?: 'default' | 'cancel' | 'destructive' };
export type MenuItem = { label: string; onPress: () => void; destructive?: boolean };

export type Dialog =
  | { kind: 'alert'; title: string; message?: string; buttons: DialogButton[] }
  | { kind: 'menu'; title?: string; items: MenuItem[] }
  | { kind: 'prompt'; title: string; message?: string; placeholder?: string; initial?: string; confirm: string; resolve: (v: string | null) => void };

type State = { open: (Dialog & { id: number }) | null; queue: (Dialog & { id: number })[] };

/**
 * Where popups draw. On iPhone a popup can't open over a sheet (Settings, an event, a new team)
 * from the root of the app, so every sheet mounts its own host and the newest one draws.
 */
export const useDialogHosts = create<{ ids: number[] }>(() => ({ ids: [] }));
let hostId = 0;
export function registerDialogHost() {
  const me = ++hostId;
  useDialogHosts.setState((s) => ({ ids: [...s.ids, me] }));
  return { id: me, unregister: () => useDialogHosts.setState((s) => ({ ids: s.ids.filter((x) => x !== me) })) };
}

let id = 0;
export const useDialog = create<State>()(() => ({ open: null, queue: [] }));

function push(d: Dialog) {
  const item = { ...d, id: ++id };
  useDialog.setState((s) => (s.open ? { queue: [...s.queue, item] } : { open: item }));
}

/** Closes the open popup and shows the next one waiting, if any. */
export function closeDialog() {
  useDialog.setState((s) => ({ open: s.queue[0] ?? null, queue: s.queue.slice(1) }));
}

/** Same shape as React Native's Alert.alert. With no buttons, a single OK. */
export function alert(title: string, message?: string, buttons?: DialogButton[]) {
  push({ kind: 'alert', title, message, buttons: buttons?.length ? buttons : [{ text: 'OK' }] });
}

/** A yes/no question. Resolves true when they pick the action. */
export function confirm(title: string, message: string | undefined, action: string, opts?: { destructive?: boolean }): Promise<boolean> {
  return new Promise((resolve) =>
    alert(title, message, [
      { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
      { text: action, style: opts?.destructive ? 'destructive' : 'default', onPress: () => resolve(true) },
    ]),
  );
}

/** A list of actions in a sheet from the bottom, with Cancel. */
export function menu(items: MenuItem[], title?: string) {
  push({ kind: 'menu', title, items });
}

/** Asks for a line of text. Resolves null when they cancel or leave it empty. */
export function prompt(title: string, opts?: { message?: string; placeholder?: string; initial?: string; confirm?: string }): Promise<string | null> {
  return new Promise((resolve) => push({ kind: 'prompt', title, message: opts?.message, placeholder: opts?.placeholder, initial: opts?.initial, confirm: opts?.confirm ?? 'Done', resolve }));
}
