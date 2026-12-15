/**
 * When two people in a team record the same meeting and both share it, Tentey reasons over both
 * notes: are these really one meeting? If so it writes one combined note, keeps every action item
 * once (with who owns it), and says plainly where the two recordings disagree.
 */

import { z } from 'zod';

import type { ThreadRow } from './db.js';
import { STYLE } from './style.js';

export const MergeRequest = z.object({
  teamId: z.string().uuid(),
  /** The message that just shared a note. */
  messageId: z.string().uuid(),
});

export const MergeDraft = z.object({
  sameMeeting: z.boolean().describe('true only if both notes are clearly the same conversation (same time, same topic, overlapping people), not just similar topics'),
  title: z.string().describe('7 words max, specific, sentence case'),
  summary: z.string().describe('one or two short sentences, 30 words max, the single most important point in **bold**'),
  sections: z
    .array(z.object({ heading: z.string().describe('2 to 5 words'), bullets: z.array(z.string()).describe('2 to 6 bullets, 14 words max, key words in **bold**') }))
    .describe('1 to 4 sections covering everything that matters from either note, nothing repeated'),
  todos: z.array(z.object({ text: z.string().describe('the action, starting with who owns it when known'), due: z.string().optional() })).describe('every real action item from either note, each exactly once'),
  differences: z.array(z.string()).describe('where the two notes disagree or one caught something the other missed that matters (a different number, date, owner or decision). Empty if they agree. 20 words max each'),
});
export type MergeDraft = z.infer<typeof MergeDraft>;

export const MERGE_TEAM_PROMPT = `You're Tentey, inside a team app where people record meetings on their phones and share the notes into a group chat. Two teammates may have recorded the same meeting, so you have two notes written from two recordings.

First decide whether they're the same meeting. Same time window plus the same topic and people means yes. Same topic at a different time (a follow-up, a weekly sync from another week) means no. If no, set sameMeeting false and keep the rest minimal.

If yes, write one combined note the whole team can trust:
- Merge them; don't list them side by side. Where one note has a detail the other missed, keep it.
- Every action item once, de-duplicated even when worded differently, with the owner first when known.
- If the notes disagree (a number, a date, who owns something, what was decided), don't pick silently: put the version you're more confident in into the note, and list the disagreement in differences so the team can settle it. One recording being clearer or longer is a reason for more confidence; say nothing you can't support.
- Never invent anything that's in neither note.

${STYLE}`;

type SharedNote = NonNullable<ThreadRow['note']> & { endedAt?: number; people?: string[] };

export function noteWindow(n: SharedNote): [number, number] {
  const start = n.startedAt ?? 0;
  const end = n.endedAt && n.endedAt > start ? n.endedAt : start + 60 * 60_000;
  return [start, end];
}

/** Notes from other people in the thread whose recording overlaps this one in time. */
export function overlapping(rows: ThreadRow[], target: ThreadRow): ThreadRow[] {
  if (!target.note?.startedAt) return [];
  const [s, e] = noteWindow(target.note as SharedNote);
  return rows.filter((r) => {
    if (r.id === target.id || !r.note?.startedAt || r.agent || r.author === target.author) return false;
    if ((r.note as { merged?: boolean }).merged) return false;
    const [rs, re] = noteWindow(r.note as SharedNote);
    return rs < e + 10 * 60_000 && s < re + 10 * 60_000;
  });
}

function asText(n: SharedNote, who: string): string {
  const lines = (n.blocks ?? []).map((b) => (b.type === 'todo' ? `- [${b.done ? 'x' : ' '}] ${b.text}${b.due ? ` (due ${b.due})` : ''}` : b.type === 'h' || b.type === 'heading' ? `## ${b.text}` : `- ${b.text}`));
  const [s, e] = noteWindow(n);
  return [
    `NOTE recorded by ${who}`,
    `Time: ${new Date(s).toISOString()} to ${new Date(e).toISOString()}`,
    `Title: ${n.title ?? ''}`,
    n.people?.length ? `People: ${n.people.join(', ')}` : '',
    `Summary: ${n.summary ?? ''}`,
    lines.join('\n'),
  ]
    .filter(Boolean)
    .join('\n')
    .slice(0, 30_000);
}

export const mergeInput = (a: SharedNote, aWho: string, b: SharedNote, bWho: string) => `${asText(a, aWho)}\n\n---\n\n${asText(b, bWho)}`;

const id = () => Math.random().toString(36).slice(2, 10);

/** The combined note as a shared-note snapshot the app already knows how to show. */
export function mergedNote(d: MergeDraft, a: SharedNote, b: SharedNote, names: string[]) {
  const [as, ae] = noteWindow(a);
  const [bs, be] = noteWindow(b);
  const blocks = [
    ...d.sections.flatMap((s) => [{ id: id(), type: 'h', text: s.heading }, ...s.bullets.map((t) => ({ id: id(), type: 'li', text: t }))]),
    ...(d.todos.length ? [{ id: id(), type: 'h', text: 'Next steps', icon: 'action' }, ...d.todos.map((t) => ({ id: id(), type: 'todo', text: t.text, done: false, ...(t.due ? { due: t.due } : {}) }))] : []),
    ...(d.differences.length ? [{ id: id(), type: 'h', text: 'Where the recordings differ', icon: 'question' }, ...d.differences.map((t) => ({ id: id(), type: 'li', text: t }))] : []),
  ];
  return {
    id: `merged-${id()}`,
    title: d.title,
    summary: d.summary,
    kind: 'meeting',
    startedAt: Math.min(as, bs),
    endedAt: Math.max(ae, be),
    people: [...new Set([...(a.people ?? []), ...(b.people ?? [])])],
    blocks,
    merged: true,
    mergedFrom: names,
  };
}
