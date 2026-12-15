import { menu, prompt, type MenuItem } from '@/lib/dialog';

export type { MenuItem };

/** A sheet of actions from the bottom (Tentey's own; same on every platform). */
export function showMenu(items: MenuItem[], title?: string) {
  menu(items, title);
}

/** Asks for a line of text. */
export function askText(title: string, onDone: (text: string) => void, placeholder?: string) {
  void prompt(title, { placeholder }).then((t) => t && onDone(t));
}
