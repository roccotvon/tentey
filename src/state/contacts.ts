import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import { storage } from '@/lib/storage';

/**
 * Everyone you've emailed or told Tentey about, kept on this phone for good. It grows on its own:
 * each address you send to, and each "Jack's email is jack@atlas.com" you say in Ask, is added or
 * updated. Compose suggests from it, and Ask gets it with every question, so "email Jack" just works.
 */
export type Contact = { email: string; name: string; uses: number; last: number };

type State = {
  contacts: Contact[];
  remember: (email: string, name?: string) => void;
  forget: (email: string) => void;
};

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;

/** "jack.smith@atlas.com" -> "Jack Smith", when no one told us the name. */
export function nameFromEmail(email: string): string {
  return email
    .split('@')[0]
    .split(/[._-]+/)
    .filter((w) => w && !/\d/.test(w))
    .map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase())
    .join(' ');
}

export const useContacts = create<State>()(
  persist(
    (set) => ({
      contacts: [],
      remember: (raw, name) =>
        set((s) => {
          const email = raw.trim().toLowerCase();
          if (!EMAIL.test(email)) return s;
          const clean = name?.replace(/\s+/g, ' ').trim().slice(0, 80);
          const had = s.contacts.find((c) => c.email === email);
          const next: Contact = had
            ? { ...had, name: clean || had.name, uses: had.uses + 1, last: Date.now() }
            : { email, name: clean || nameFromEmail(email), uses: 1, last: Date.now() };
          return { contacts: [next, ...s.contacts.filter((c) => c.email !== email)].slice(0, 1000) };
        }),
      forget: (email) => set((s) => ({ contacts: s.contacts.filter((c) => c.email !== email.toLowerCase()) })),
    }),
    { name: 'tentey.contacts', storage: createJSONStorage(() => storage), version: 1 },
  ),
);

/** Best matches for what's typed in a To field: by name or address, most used first. */
export function suggestContacts(query: string, skip: string[] = [], limit = 4): Contact[] {
  const q = query.trim().toLowerCase();
  const taken = new Set(skip.map((e) => e.toLowerCase()));
  return useContacts
    .getState()
    .contacts.filter((c) => !taken.has(c.email) && (!q || c.email.includes(q) || c.name.toLowerCase().split(' ').some((w) => w.startsWith(q)) || c.name.toLowerCase().startsWith(q)))
    .sort((a, b) => b.uses - a.uses || b.last - a.last)
    .slice(0, limit);
}

/**
 * Picks up addresses someone tells Tentey in plain words: "Jack's email is jack@atlas.com",
 * "email for Maria Lopez: maria@x.co", "jack@atlas.com is Jack". Returns how many it learned.
 */
export function learnFromText(text: string): number {
  const patterns = [
    /([A-Z][\p{L}'-]+(?:\s+[A-Z][\p{L}'-]+)?)['’]s\s+(?:work\s+|personal\s+)?e-?mail(?:\s+address)?\s+is\s+([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})/giu,
    /e-?mail(?:\s+address)?\s+(?:for|of)\s+([A-Z][\p{L}'-]+(?:\s+[A-Z][\p{L}'-]+)?)\s*(?:is|:|=)\s*([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})/giu,
    /([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})\s+is\s+([A-Z][\p{L}'-]+(?:\s+[A-Z][\p{L}'-]+)?)/gu,
  ];
  let n = 0;
  const { remember } = useContacts.getState();
  for (const [i, re] of patterns.entries()) {
    for (const m of text.matchAll(re)) {
      const [name, email] = i === 2 ? [m[2], m[1]] : [m[1], m[2]];
      remember(email, name);
      n += 1;
    }
  }
  return n;
}

/** The address book as lines for Ask, so it can recall anyone's email. */
export const contactLines = (limit = 150) =>
  [...useContacts.getState().contacts]
    .sort((a, b) => b.uses - a.uses || b.last - a.last)
    .slice(0, limit)
    .map((c) => `Contact: ${c.name || c.email} <${c.email}>`);
