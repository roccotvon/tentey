import { useEffect, useRef } from 'react';

import { isMac } from '@/lib/platform';

/**
 * Things you can do from anywhere: the command bar (Ctrl/⌘+K), a keyboard shortcut, or a button.
 * App runs them, switching screens when it has to; the screen that owns one (Docs makes pages,
 * Notes makes notes) hears it here.
 */
export type Command = 'new-page' | 'new-sheet' | 'new-note' | 'docs-ai' | 'docs-keys' | 'open-doc' | 'open-live-doc';

const EVENT = 'tentey:command';

export function send(command: Command, arg?: string) {
  window.dispatchEvent(new CustomEvent(EVENT, { detail: { command, arg } }));
}

/** Calls `fn` for each command sent while the component is on screen. */
export function useCommands(fn: (command: Command, arg?: string) => void) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    const on = (e: Event) => {
      const { command, arg } = (e as CustomEvent<{ command: Command; arg?: string }>).detail;
      ref.current(command, arg);
    };
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
}

/**
 * Whether a key press belongs to what you're typing in (a field, a page, a sheet) rather than to
 * the app. Single-key shortcuts only work when focus is on the page itself or on a button.
 */
export function typing(e: KeyboardEvent): boolean {
  const el = document.activeElement as HTMLElement | null;
  if (!el || el === document.body) return false;
  if (el.isContentEditable || el.closest('[contenteditable="true"]')) return true;
  if (el.tagName === 'BUTTON' || el.tagName === 'A') return false;
  return true;
}

/** "Mod+Shift+N" as this computer writes it. */
export const keyText = (k: string) => k.replace(/Mod/g, isMac ? '⌘' : 'Ctrl').replace(/Alt/g, isMac ? '⌥' : 'Alt');

/** Every app-wide shortcut, for the shortcuts sheet and the hints in the command bar. */
export const APP_KEYS: [string, string][] = [
  ['Search and commands', 'Mod+K or /'],
  ['Go to Home, Chats, Docs, Notes, Ask, Schedule', 'G then H, C, D, N, A, S'],
  ['Go to a screen by its place', 'Mod+1 to 6'],
  ['New note (a new page in Docs)', 'Mod+N'],
  ['New sheet', 'Mod+Shift+N'],
  ['Start or stop taking notes', 'Mod+Shift+R'],
  ['Next / previous in a list', 'J / K or Down / Up'],
  ['Keyboard shortcuts', '? or Mod+/'],
];

/** The hint shown beside a command bar item. */
export const HINT: Record<string, string> = {
  'new-note': 'Mod+N',
  'new-page': 'Mod+N',
  'new-sheet': 'Mod+Shift+N',
  record: 'Mod+Shift+R',
  shortcuts: 'Mod+/',
  home: 'G H',
  chats: 'G C',
  docs: 'G D',
  notes: 'G N',
  ask: 'G A',
  schedule: 'G S',
};
