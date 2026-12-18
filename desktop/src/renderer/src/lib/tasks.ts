/**
 * Tasks in chat: a card anyone can post into a chat, saying what needs doing, who's doing it and
 * by when, and that anyone in the chat can tick off.
 *
 * A task is an ordinary message with `card = { type: 'task', … }`. Its text says the same in words
 * ("Task for @alex: Send the deck · Due Fri, Dec 19"), so anything that doesn't draw the card yet
 * (the phone, a notification, the chat list) still reads right. Done is a ✓ reaction on it, so
 * ticking it off needs nothing new in the database and shows on every device at once.
 */
import { displayName, type Message, personById, plainLine } from '@/lib/chats';
import { supabase } from '@/lib/supabase';

export type TaskCard = { type: 'task'; title: string; assignee: string | null; due: string | null };
export const DONE = '✓';

export const isTask = (m: Pick<Message, 'card'>): m is Pick<Message, 'card'> & { card: TaskCard } => (m.card as { type?: string } | null)?.type === 'task';

/* ---------- Dates ---------- */

const day = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const fromDay = (s: string) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y!, m! - 1, d!);
};
export const today = () => day(new Date());
export function inDays(n: number) {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return day(d);
}
/** The next given weekday (0 Sunday … 6 Saturday), never today. */
export function nextWeekday(w: number) {
  const d = new Date();
  d.setDate(d.getDate() + (((w - d.getDay() + 7) % 7) || 7));
  return day(d);
}

/** "Today", "Tomorrow", "Fri", "Dec 19"; and whether it's late or close. */
export function dueLabel(due: string | null): { text: string; late: boolean; soon: boolean } | null {
  if (!due) return null;
  const d = fromDay(due);
  const t0 = fromDay(today());
  const diff = Math.round((d.getTime() - t0.getTime()) / 864e5);
  const text =
    diff === 0
      ? 'Today'
      : diff === 1
        ? 'Tomorrow'
        : diff === -1
          ? 'Yesterday'
          : diff > 1 && diff < 7
            ? d.toLocaleDateString([], { weekday: 'long' })
            : d.toLocaleDateString([], { month: 'short', day: 'numeric', ...(d.getFullYear() !== t0.getFullYear() ? { year: 'numeric' } : {}) });
  return { text, late: diff < 0, soon: diff >= 0 && diff <= 1 };
}

/** "by Friday", "tomorrow", "EOD", "next week" in a line of text, as a day. */
export function dueIn(text: string): string | null {
  const t = text.toLowerCase();
  if (/\b(today|tonight|eod|end of (the )?day)\b/.test(t)) return today();
  if (/\btomorrow\b/.test(t)) return inDays(1);
  if (/\bnext week\b/.test(t)) return nextWeekday(1);
  if (/\b(eow|end of (the )?week)\b/.test(t)) return nextWeekday(5);
  const days = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const hit = days.findIndex((d) => new RegExp(`\\b${d.slice(0, 3)}(${d.slice(3)})?\\b`).test(t));
  if (hit >= 0) return new Date().getDay() === hit ? today() : nextWeekday(hit);
  return null;
}

/* ---------- Posting ---------- */

/** The task in words, for the phone, notifications and the chat list. */
export function taskText(card: TaskCard): string {
  const who = card.assignee ? personById(card.assignee) : null;
  const due = dueLabel(card.due);
  return `Task${who?.username ? ` for @${who.username}` : ''}: ${card.title}${due ? ` · Due ${due.text}` : ''}`;
}

/** Posts a task into a chat (a channel of a team, or a direct message) and tells the others' phones. */
export async function postTask(teamId: string, channelId: string | null, input: { title: string; assignee: string | null; due: string | null }): Promise<Message> {
  const title = plainLine(input.title).slice(0, 200);
  if (!title) throw new Error('Say what needs doing.');
  const card: TaskCard = { type: 'task', title, assignee: input.assignee, due: input.due };
  const row = { team_id: teamId, body: taskText(card), card, reply_to: null, ...(channelId ? { channel_id: channelId } : {}) };
  const { data, error } = await supabase.from('team_messages').insert(row).select('*').single();
  if (error || !data) throw new Error('Couldn’t add the task.');
  const m = data as Message;
  const token = (await supabase.auth.getSession()).data.session?.access_token ?? '';
  void window.tentey.chat?.notify({ teamId, messageId: m.id }, token);
  return m;
}

/* ---------- From the Tasks agent ---------- */

/**
 * The Tasks agent's list ("- **Alex**: send the deck by Friday") as tasks to post: each line's
 * person matched to someone in the chat by first name or @username, and its day read from the words.
 */
export function tasksFromList(body: string, people: string[]): { title: string; assignee: string | null; due: string | null }[] {
  const out: { title: string; assignee: string | null; due: string | null }[] = [];
  for (const raw of body.split('\n')) {
    if (!/^\s*(?:[-*•]|\d+[.)])\s+/.test(raw)) continue;
    let line = plainLine(raw.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').replace(/^\[ \]\s*/, ''));
    let assignee: string | null = null;
    const lead = /^@?([\p{L}][\p{L}0-9_.' -]{0,40}?)\s*[:—–-]\s+/u.exec(line);
    if (lead) {
      const name = lead[1]!.trim().toLowerCase();
      const hit = people.find((id) => {
        const p = personById(id);
        const first = displayName(p).replace(/^@/, '').split(/\s+/)[0]!.toLowerCase();
        return p?.username?.toLowerCase() === name || first === name || displayName(p).toLowerCase() === name;
      });
      if (hit) {
        assignee = hit;
        line = line.slice(lead[0].length);
      }
    }
    const due = dueIn(line);
    const title = line.replace(/\s*[,(]?\s*\b(by|due|before|for|on)\s+(today|tomorrow|eod|end of (the )?(day|week)|next week|(mon|tues|wednes|thurs|fri|satur|sun)day)\b\)?\.?$/i, '').trim();
    if (title) out.push({ title: title[0]!.toUpperCase() + title.slice(1), assignee, due });
  }
  return out.slice(0, 20);
}
