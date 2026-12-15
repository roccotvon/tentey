/** Turning cloud notes into what the brain reads, and answers into texts. */

import type { CloudNote } from './db.js';
import type { NoteRef } from './day.js';

const STOP = new Set(
  'a an and are at be but by did do for from had has have i in is it me my of on or so that the this to was we what when where who why will with you your about does how'.split(' '),
);
const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9\s']/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOP.has(w));

export const lines = (n: CloudNote) =>
  (n.blocks ?? []).filter((b) => b.text?.trim() && b.type !== 'h').map((b) => (b.type === 'todo' ? `${b.done ? '[done] ' : '[to do] '}${b.text.trim()}` : b.text.trim()));

export const asRef = (n: CloudNote): NoteRef => ({
  id: n.id,
  title: n.title || 'Untitled',
  summary: n.summary ?? '',
  bullets: lines(n).slice(0, 30),
  startedAt: new Date(n.startedAt).toISOString(),
});

/** Today's notes, then the ones sharing the most words with the question, then the most recent. */
export function pickNotes(question: string, notes: CloudNote[], timezone: string, limit = 20): CloudNote[] {
  const qs = new Set(words(question));
  const day = (t: number) => new Date(t).toLocaleDateString('en-CA', { timeZone: timezone });
  const today = day(Date.now());
  const now = Date.now();
  const scored = notes.map((n) => {
    let hit = 0;
    for (const w of words([n.title, n.summary, n.folder ?? '', ...(n.people ?? []), ...lines(n)].join(' '))) if (qs.has(w)) hit += 1;
    const days = (now - n.startedAt) / 86_400_000;
    return { n, score: (day(n.startedAt) === today ? 100 : 0) + hit * 3 + Math.max(0, 3 - days * 0.25) };
  });
  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((s) => s.n);
}

/** A finished note as a text: title, summary, action items. Short enough to read on a lock screen. */
export function recapText(n: CloudNote): string {
  const todos = (n.blocks ?? []).filter((b) => b.type === 'todo' && b.text.trim() && !b.done).map((b) => `• ${b.text.trim()}${b.due ? ` (${b.due.slice(5, 10)})` : ''}`);
  const parts = [n.title || 'Your notes'];
  if (n.summary) parts.push(n.summary);
  if (todos.length) parts.push(`Action items:\n${todos.slice(0, 8).join('\n')}`);
  parts.push('Reply to ask me anything about it.');
  return parts.join('\n\n');
}
