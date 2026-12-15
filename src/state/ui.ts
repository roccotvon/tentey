import { create } from 'zustand';

import type { SharedNote } from '@/services/social';

/** Ephemeral UI state shared across screens (not persisted). */

export type ToastTone = 'done' | 'info' | 'warn';

type UIState = {
  toast: { id: number; text: string; tone: ToastTone; action?: { label: string; onPress: () => void } } | null;
  /** The shared note being read (opened from a team thread). */
  viewing: { note: SharedNote; from: string } | null;
  /** A note waiting to go out with the next text in Ask. */
  attached: string | null;
  attach: (noteId: string | null) => void;
  showToast: (text: string, opts?: { tone?: ToastTone; action?: { label: string; onPress: () => void } }) => void;
  hideToast: () => void;
  view: (v: UIState['viewing']) => void;
};

let toastId = 0;

export const useUI = create<UIState>()((set) => ({
  toast: null,
  viewing: null,
  attached: null,
  attach: (attached) => set({ attached }),
  showToast: (text, opts) => set({ toast: { id: ++toastId, text, tone: opts?.tone ?? 'done', action: opts?.action } }),
  hideToast: () => set({ toast: null }),
  view: (viewing) => set({ viewing }),
}));

export const toast = (text: string, opts?: Parameters<UIState['showToast']>[1]) => useUI.getState().showToast(text, opts);
