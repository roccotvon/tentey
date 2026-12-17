import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import { storage } from '@/lib/storage';

export type ThemePref = 'system' | 'light' | 'dark';

type Settings = {
  onboarded: boolean;
  name: string;
  /** Your @handle, cached from your profile so it shows offline. */
  username: string;
  theme: ThemePref;
  haptics: boolean;
  /** They agreed that what Tentey hears is sent to its AI to be written up. */
  consent: boolean;
  /** Agreed to the chat rules (no spam, harassment or explicit content) before their first message. */
  chatRules: boolean;
  /** Listening was on when the app last closed: turn it back on at launch. */
  alwaysOn: boolean;
  /** Read the iPhone's own calendars (iCloud, and any Google/Outlook accounts added in iOS Settings). */
  deviceCalendars: boolean;
  /** Device calendar ids they switched off. Empty means all. */
  hiddenCalendars: string[];
  /** Calendar new events always go to; empty means Tentey picks the right one for each event. */
  defaultCalendarId: string;
  /** Folders notes are filed in. Tentey picks one per note and can add new ones. */
  folders: string[];
  /** Which nudges Tentey sends. */
  /** smart: the morning brief, a prep note before a meeting you've had before, and a heads-up for events with a place. Missing means on. */
  notify: { meetings: boolean; notes: boolean; reminders: boolean; digest: boolean; smart?: boolean };
  /** Text your recap to your linked phone (Sendblue) after each meeting. */
  textRecaps: boolean;
  /** Words and names Tentey should spell their way. */
  vocabulary: string[];
  /** Open Tentey with Face ID, and lock it again after a minute away. */
  appLock: boolean;
  /** Onboarding answers: where they heard of Tentey and what their team is like. Agents read `team` as context. */
  about: { source: string; size: string; role: string; team: string };
  /** Whether they've agreed to send recordings, notes and team messages to the AI provider (xAI). Guideline 5.1.2(i). */
  aiConsent: boolean;
  /** Find a time: who can see when you're free (only busy times, never what they are). */
  freeBusy: 'off' | 'chats' | 'anyone';
  set: (patch: Partial<Omit<Settings, 'set' | 'reset'>>) => void;
  reset: () => void;
};

const initial = {
  onboarded: false,
  name: '',
  username: '',
  theme: 'light' as ThemePref,
  haptics: true,
  consent: false,
  chatRules: false,
  alwaysOn: false,
  deviceCalendars: false,
  hiddenCalendars: [] as string[],
  defaultCalendarId: '',
  folders: ['Clients', 'Internal', 'Recruiting', 'Personal'],
  notify: { meetings: true, notes: true, reminders: true, digest: true, smart: true },
  textRecaps: false,
  vocabulary: [] as string[],
  appLock: false,
  about: { source: '', size: '', role: '', team: '' },
  aiConsent: false,
  freeBusy: 'off' as 'off' | 'chats' | 'anyone',
};

export const useSettings = create<Settings>()(
  persist(
    (set) => ({
      ...initial,
      set: (patch) => set(patch),
      reset: () => set(initial),
    }),
    { name: 'tentey.settings', storage: createJSONStorage(() => storage), version: 2, migrate: (old) => ({ ...initial, ...(old as object), theme: 'light' }) as never },
  ),
);
