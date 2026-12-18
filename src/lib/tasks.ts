/**
 * Tasks in chat: a card anyone can post into a chat, saying what needs doing, who's doing it and by
 * when, and that anyone in the chat can tick off. The same format as the desktop app.
 *
 * A task is an ordinary message with `card = { type: 'task', … }`. Its text says the same in words
 * ("Task for @alex: Send the deck · Due Friday"), so anything that doesn't draw the card (an older
 * build, a notification, the chat list) still reads right. Done is a ✓ reaction on it.
 *
 * Nothing here touches React Native, so it can be checked on its own.
 */

export type TaskCard = { type: 'task'; title: string; assignee: string | null; due: string | null };
export type NewTask = { title: string; assignee: string | null; due: string | null };
/** Who a task can go to: anyone in the chat. */
export type TaskPerson = { id: string; username: string; name: string };

/** The reaction that means done (U+2713). */
export const DONE = '✓';
export const TITLE_MAX = 200;

export const isTaskCard = (card: unknown): card is TaskCard => {
  const c = card as Partial<TaskCard> | null | undefined;
  return Boolean(c && c.type === 'task' && typeof c.title === 'string');
};

/* ---------- Days (YYYY-MM-DD, in the phone's own time zone) ---------- */

export const dayOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const fromDay = (s: string) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
};
export const today = (now = new Date()) => dayOf(now);
export function inDays(n: number, now = new Date()) {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  d.setDate(d.getDate() + n);
  return dayOf(d);
}
/** The next given weekday (0 Sunday … 6 Saturday), never today. */
export function nextWeekday(w: number, now = new Date()) {
  return inDays((w - now.getDay() + 7) % 7 || 7, now);
}
const isDay = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && dayOf(fromDay(s)) === s;

/** "Today", "Tomorrow", "Friday", "Dec 25"; whether it's late, and whether it's today or tomorrow. */
export function dueLabel(due: string | null | undefined, now = new Date()): { text: string; late: boolean; soon: boolean } | null {
  if (!isDay(due)) return null;
  const d = fromDay(due);
  const t0 = fromDay(today(now));
  const diff = Math.round((d.getTime() - t0.getTime()) / 864e5);
  const text =
    diff === 0
      ? 'Today'
      : diff === 1
        ? 'Tomorrow'
        : diff === -1
          ? 'Yesterday'
          : diff > 1 && diff < 7
            ? d.toLocaleDateString('en-US', { weekday: 'long' })
            : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(d.getFullYear() !== t0.getFullYear() ? { year: 'numeric' } : {}) });
  return { text, late: diff < 0, soon: diff >= 0 && diff <= 1 };
}

// A weekday: the full name anywhere ("Friday"), a short one only after by/on/due ("by Fri"), so
// "sat down with Sam" isn't Saturday.
const SHORT = ['sun', 'mon', 'tues?', 'wed', 'thu(?:rs?)?', 'fri', 'sat'];
const FULL = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const DAY_WORD = FULL.map((full, i) => new RegExp(`\\b${full}\\b|\\b(?:by|on|due|before|until)\\s+${SHORT[i]}\\b\\.?`));

/** A day in a line of text ("by Friday", "tomorrow", "EOD", "next week"), or null. */
export function dueIn(text: string, now = new Date()): string | null {
  const t = text.toLowerCase();
  if (/\b(today|tonight|eod|end of (the )?day)\b/.test(t)) return today(now);
  if (/\btomorrow\b/.test(t)) return inDays(1, now);
  if (/\bnext week\b/.test(t)) return nextWeekday(1, now);
  if (/\b(eow|end of (the )?week)\b/.test(t)) return nextWeekday(5, now);
  const hit = DAY_WORD.findIndex((re) => re.test(t));
  if (hit >= 0) return now.getDay() === hit ? today(now) : nextWeekday(hit, now);
  return null;
}

/* ---------- Words ---------- */

/** One line of plain text: no ** marks, bullets or runs of spaces. */
export const plainLine = (s: string) =>
  s
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/^\s*[-•*]\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();

export const displayName = (p: Pick<TaskPerson, 'name' | 'username'> | null | undefined) => p?.name?.trim() || (p?.username ? `@${p.username}` : 'Someone');
export const firstName = (p: Pick<TaskPerson, 'name' | 'username'> | null | undefined) => displayName(p).replace(/^@/, '').split(/\s+/)[0];
/** "Alex Kim" → "AK", "@sam" → "S". */
export function initials(name: string) {
  const parts = name.replace(/^@/, '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return (parts.length > 1 ? parts[0][0] + parts[parts.length - 1][0] : parts[0][0]).toUpperCase();
}

/** The task in words: the message body, the push and the chat list. "Task for @alex: Send the deck · Due Friday". */
export function taskText(card: Pick<TaskCard, 'title' | 'assignee' | 'due'>, who: TaskPerson | null | undefined, now = new Date()): string {
  const due = dueLabel(card.due, now);
  return `Task${who?.username ? ` for @${who.username}` : ''}: ${card.title}${due ? ` · Due ${due.text}` : ''}`;
}

/** At most 200 characters, cut between whole characters (half an emoji is refused by the database). */
const clip = (s: string) => Array.from(s).slice(0, TITLE_MAX).join('').trim();

/** The card to save, or the reason it can't be: a title (one line, at most 200 characters) and a real day. */
export function makeTask(input: NewTask): TaskCard {
  const title = clip(plainLine(input.title));
  if (!title) throw new Error('Say what needs doing.');
  return { type: 'task', title, assignee: input.assignee || null, due: isDay(input.due) ? input.due : null };
}

/* ---------- From the Tasks agent ---------- */

const BULLET = /^\s*(?:[-*•]|\d+[.)])\s+/;
const TRAILING_DAY =
  /\s*[,(–—-]?\s*\b(?:by|due|before|for|on|until)?\s*(?:today|tonight|tomorrow|eod|eow|end of (?:the )?(?:day|week)|next week|(?:this )?(?:mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun)(?:day)?)\b\)?\.?$/i;
const NOBODY = /^(?:no owner|unassigned|nobody|no one|anyone|someone|needs an owner|open|other|team|everyone)\b/i;

/**
 * The Tasks agent's list as tasks to post, one per bullet, with the person matched to someone in the
 * chat by first name, full name or @username, and the day read from the words. It reads both shapes
 * the agent writes: "- **Alex**: send the deck by Friday", and a name on its own line ("**Alex**",
 * "Alex:", "### Alex") with that person's bullets under it. "No owner" headings mean anyone.
 */
export function tasksFromList(body: string, people: TaskPerson[], now = new Date()): NewTask[] {
  const match = (raw: string): TaskPerson | null => {
    const name = raw.trim().replace(/^@/, '').toLowerCase();
    if (!name) return null;
    return (
      people.find((p) => p.username.toLowerCase() === name) ??
      people.find((p) => displayName(p).toLowerCase() === name) ??
      people.find((p) => firstName(p).toLowerCase() === name) ??
      null
    );
  };
  const out: NewTask[] = [];
  let group: TaskPerson | null = null;
  for (const raw of body.split('\n')) {
    if (!raw.trim()) continue;
    if (!BULLET.test(raw)) {
      // A heading: "**Alex**", "Alex:", "### Alex (2)", "**No owner:**". Anything longer is a sentence.
      const head = plainLine(raw.replace(/^\s*#+\s*/, ''))
        .replace(/\s*\(\d+\)\s*/, '')
        .replace(/[:：]\s*$/, '')
        .trim();
      if (head.split(/\s+/).length <= 4 && !/[.!?]$/.test(head)) group = NOBODY.test(head) ? null : match(head);
      else group = null;
      continue;
    }
    let line = plainLine(raw.replace(BULLET, '').replace(/^\[[ xX]?\]\s*/, ''));
    if (/^\[[xX]\]/.test(raw.replace(BULLET, ''))) continue;
    let assignee = group;
    const lead = /^@?([\p{L}][\p{L}0-9_.' -]{0,40}?)\s*[:—–-]\s+/u.exec(line);
    if (lead) {
      const who = NOBODY.test(lead[1]) ? null : match(lead[1]);
      if (who || NOBODY.test(lead[1])) {
        assignee = who;
        line = line.slice(lead[0].length);
      }
    }
    const due = dueIn(line, now);
    const title = (due ? line.replace(TRAILING_DAY, '') : line).replace(/[.;,]$/, '').trim();
    if (title) out.push({ title: clip(title[0].toUpperCase() + title.slice(1)), assignee: assignee?.id ?? null, due });
  }
  return out.slice(0, 20);
}
