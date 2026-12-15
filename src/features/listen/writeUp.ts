import { block, noteTodos, plain } from '@/domain/blocks';
import type { Block, Note } from '@/domain/types';

/**
 * Reading a finished write-up back as the parts a note screen shows: the decisions, the action
 * items with who owns each one, and everything else. Plain functions over a note's blocks, so the
 * desktop app can show the same note the same way.
 */

export type WriteUpParts = {
  /** The decisions section (its heading first), or empty. */
  decisions: Block[];
  /** The action items section (its heading first), or empty. Checkboxes written elsewhere stay in the body. */
  actions: Block[];
  /** Everything else, in order: the part you edit like a document. */
  body: Block[];
};

const DECISION = /\b(decision|decided|agreed|agreement)/i;
const ACTION = /\b(next steps?|action items?|to-?dos?|follow-?ups?|tasks?)\b/i;

function sectionOf(h: Block): keyof WriteUpParts {
  if (h.icon === 'decision' || DECISION.test(h.text)) return 'decisions';
  if (h.icon === 'action' || ACTION.test(h.text)) return 'actions';
  return 'body';
}

/** Splits a note's blocks into decisions, action items and the rest. Joining them back loses nothing. */
export function splitWriteUp(blocks: Block[]): WriteUpParts {
  const parts: WriteUpParts = { decisions: [], actions: [], body: [] };
  let into: keyof WriteUpParts = 'body';
  for (const b of blocks) {
    if (b.type === 'h') into = sectionOf(b);
    // Only the first decisions / actions section is lifted out; a second one stays where it was written.
    if (into !== 'body' && b.type === 'h' && parts[into].length) into = 'body';
    parts[into].push(b);
  }
  // An actions section with nothing to tick goes back to the body, and so does an empty decisions heading.
  if (!parts.actions.some((b) => b.type === 'todo')) {
    parts.body.push(...parts.actions);
    parts.actions = [];
  }
  if (!parts.decisions.some((b) => b.type !== 'h' && b.text.trim())) {
    parts.body.push(...parts.decisions);
    parts.decisions = [];
  }
  return parts;
}

/** The parts back as one list: decisions, then the notes, then the action items. */
export const joinWriteUp = (p: WriteUpParts): Block[] => [...p.decisions, ...p.body, ...p.actions];

/** Adds an action item to the actions section, making the section if there isn't one. */
export function addAction(p: WriteUpParts, text: string): WriteUpParts {
  const todo = block('todo', text.trim(), { done: false });
  const actions = p.actions.length ? [...p.actions, todo] : [block('h', 'Next steps', { icon: 'action' }), todo];
  return { ...p, actions };
}

/** Words that start an instruction, not a name ("Send the deck", "Need to check"). */
const VERBS = new Set(
  'ask book call check confirm draft email find follow get have look make need plan prepare remember review schedule send set share talk try update want write circle loop reach pull put add move start finish keep let'.split(' '),
);

/**
 * Who an action item belongs to, read from how it's written: "**Sam**: send the deck",
 * "Priya to book the room", "Alex will check the numbers", or a name from the note's people at the
 * start. "I'll…" is yours. Null when it doesn't say.
 */
export function todoOwner(text: string, people: string[] = []): string | null {
  const t = plain(text).trim();
  const lower = t.toLowerCase();
  for (const p of people) {
    const name = p.trim();
    if (name && (lower.startsWith(`${name.toLowerCase()} `) || lower.startsWith(`${name.toLowerCase()}:`))) return name;
  }
  if (/^(i|i'll|i’ll|i will|me)\b/i.test(t)) return 'You';
  const bold = /^\s*\*\*([^*]{1,40})\*\*\s*(?:[:—–-]|to\b|will\b)/.exec(text);
  if (bold && bold[1].trim().split(/\s+/).length <= 3) return bold[1].trim();
  const named = /^([A-Z][\p{L}'’.-]+(?:\s[A-Z][\p{L}'’.-]+)?)\s*(?::|—|–|\s-\s|\s+(?:to|will|should|needs to|is going to)\s)/u.exec(t);
  if (named && !VERBS.has(named[1].split(/\s/)[0].toLowerCase())) return named[1];
  return null;
}

/** Initials for an owner's small round badge: "Sam Lee" -> "SL", "You" -> "Y". */
export const initials = (name: string): string =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');

/** A due date the way an email says it: "Fri, Dec 19". */
function dueText(due?: string): string {
  if (!due) return '';
  const [y, m, d] = due.slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return '';
  return new Date(y, m - 1, d).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
}

/**
 * The follow-up email, written straight from the note so it's ready the moment the note is: a
 * thank-you, the summary, what was decided and who's doing what by when. (Compose can still have
 * Tentey rewrite it.)
 */
export function followUpDraft(note: Note, sender = ''): { subject: string; body: string } {
  const { decisions } = splitWriteUp(note.blocks);
  const decided = decisions.filter((b) => b.type !== 'h' && b.text.trim()).map((b) => plain(b.text.trim()));
  const todos = noteTodos(note).filter((t) => !t.done);
  // The summary is written to the user ("you said..."), so it stays out of an email to others.
  const today = new Date(note.startedAt).toDateString() === new Date().toDateString();
  const day = today ? 'today' : `on ${new Date(note.startedAt).toLocaleDateString([], { weekday: 'long' })}`;
  const lines: string[] = ['Hi all,', '', `Thanks for the time ${day}. Here’s a quick recap of ${note.title.trim() || 'our conversation'}.`];
  if (decided.length) lines.push('', 'What we decided', ...decided.map((d) => `• ${d}`));
  if (todos.length)
    lines.push(
      '',
      'Next steps on my side',
      ...todos.map((t) => {
        const due = dueText(t.due);
        return `• ${plain(t.text.trim())}${due ? ` (by ${due})` : ''}`;
      }),
    );
  lines.push('', 'Let me know if I missed anything.', '', sender.trim() || 'Thanks');
  return { subject: `Follow-up: ${note.title.trim() || 'our conversation'}`, body: lines.join('\n') };
}
