import { create } from 'zustand';

import { contactLines, learnFromText, useContacts } from '@/state/contacts';
import { block, noteHaystack, noteLines } from '@/domain/blocks';
import type { AddedEvent, AskEmail, CalEvent, ChangedEvent, Note } from '@/domain/types';
import { uid } from '@/lib/id';
import { track } from '@/lib/analytics';
import { addDays, toDateKey } from '@/lib/time';
import { supabase } from '@/services/auth';
import { addEvent, deleteEvent, eventsOn, lastPlacement, updateEvent } from '@/services/calendar';
import { ask, explain, timezone, writeDay, type BriefNote, type EventIn } from '@/services/cloud';
import { sendEmail, type MailProvider } from '@/services/mail';
import { notesOn, useChat, useNotes } from '@/state/notes';

/**
 * Ask: Tentey's Jarvis. It answers from what it heard (notes), what it knows about them (memories)
 * and what's coming (calendar). Retrieval happens on the phone: the most relevant notes by word
 * overlap and recency go up with the question, so the brain only ever sees what it needs.
 */

const STOP = new Set(
  'a an and are at be but by did do for from had has have i in is it me my of on or so that the this to was we what when where who why will with you your about did does how'.split(
    ' ',
  ),
);
const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9\s']/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOP.has(w));

const brief = (n: Note): BriefNote => ({
  id: n.id,
  title: n.title,
  summary: n.summary,
  // The server takes lines up to 500 characters: a long paragraph is trimmed, not refused.
  bullets: noteLines(n)
    .slice(0, 30)
    .map((l) => (l.length > 480 ? `${l.slice(0, 479)}…` : l)),
  startedAt: new Date(n.startedAt).toISOString(),
});

const ev = (e: CalEvent): EventIn => ({ title: e.title, start: new Date(e.start).toISOString(), end: new Date(e.end).toISOString(), ...(e.location ? { location: e.location } : {}), ...(e.allDay ? { allDay: true } : {}) });

/** Events Tentey can offer to move or cancel: ones the calendar lets it change, at a set time. */
const changeable = (e: CalEvent) => e.editable !== false && !e.allDay;

/** The notes most likely to answer `q`: shared words weigh most, recent notes break ties. */
export function relevantNotes(q: string, notes: Note[], limit = 14): Note[] {
  const qs = new Set(words(q));
  const now = Date.now();
  const ready = notes.filter((n) => n.status === 'ready' && (n.blocks.length || n.summary));
  const scored = ready.map((n) => {
    const hay = words(noteHaystack(n));
    let hit = 0;
    for (const w of hay) if (qs.has(w)) hit += 1;
    const days = (now - n.startedAt) / 86_400_000;
    return { n, score: hit * 3 + Math.max(0, 3 - days * 0.25) };
  });
  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((s) => s.n);
}

function upcoming(): CalEvent[] {
  const today = toDateKey(new Date());
  const out: CalEvent[] = [];
  for (let i = -1; i <= 7; i++) out.push(...eventsOn(addDays(today, i)));
  const seen = new Set<string>();
  return out.filter((e) => (seen.has(e.id) ? false : (seen.add(e.id), true))).slice(0, 60);
}

/** Who Tentey answers for: just you (your notes), or a team (its shared notes and recent chat too). */
export const useAskScope = create<{ teamId: string | null; teamName: string | null }>()(() => ({ teamId: null, teamName: null }));
export const setAskScope = (team: { id: string; name: string } | null) => useAskScope.setState({ teamId: team?.id ?? null, teamName: team?.name ?? null });

type SharedRow = { id: string; body: string; created_at: string; note: { id: string; title: string; summary?: string; startedAt: number; blocks: Note['blocks'] } | null };

/** A team's shared notes and its latest messages, as context for a question about that team. */
async function teamContext(teamId: string): Promise<BriefNote[]> {
  const { data } = await supabase
    .from('team_messages')
    .select('id, body, created_at, note')
    .eq('team_id', teamId)
    .order('created_at', { ascending: false })
    .limit(120);
  const rows = (data ?? []) as SharedRow[];
  const shared = rows
    .filter((r) => r.note)
    .slice(0, 16)
    .map((r) => brief({ ...(r.note as SharedRow['note'] & object), status: 'ready' } as unknown as Note));
  const chat = rows
    .filter((r) => r.body.trim())
    .slice(0, 30)
    .reverse()
    .map((r) => r.body.trim().slice(0, 300));
  return chat.length ? [...shared, { id: `team-chat-${teamId}`, title: 'Recent team chat', summary: '', bullets: chat, startedAt: new Date().toISOString() }] : shared;
}

/** Their own message asks for something on the calendar, or says yes to Tentey offering it. */
const ASKED_TO_SCHEDULE =
  /\b(add|schedule|book|put|set ?up|calendar|plan|block|invite|remind|meet|meeting|lunch|dinner|call|appointment)\b|^\s*(yes|yeah|yep|sure|ok(ay)?|please|do it|go ahead|sounds good)\b/i;

/** Texts Tentey. A shared note (`noteId`) always goes along as context, and is enough on its own. */
export async function sendQuestion(question: string, opts: { noteId?: string } = {}): Promise<void> {
  const scope = useAskScope.getState();
  const shared = opts.noteId ? useNotes.getState().notes.find((n) => n.id === opts.noteId) : undefined;
  const typed = question.trim();
  if (!typed && !shared) return;
  const chat = useChat.getState();
  // One question at a time: a double tap (or Home's shortcut mid-answer) doesn't ask twice.
  if (chat.messages.some((m) => m.pending)) return;
  const q = (typed || 'What matters in this note, and what do I need to do?').slice(0, 3_800);
  const history = chat.messages
    .filter((m) => !m.pending && !m.failed)
    .slice(-12)
    .map((m) => ({ role: m.role, text: (m.noteId ? `${m.text}\n[Shared a note: ${useNotes.getState().notes.find((n) => n.id === m.noteId)?.title ?? 'a note'}]`.trim() : m.text).slice(0, 7_000) }));
  chat.push({ id: uid('msg'), role: 'user', text: typed, at: Date.now(), ...(shared ? { noteId: shared.id } : {}) });
  // "Jack's email is jack@atlas.com": kept in the address book for good.
  learnFromText(typed);
  const replyId = uid('msg');
  chat.push({ id: replyId, role: 'assistant', text: '', at: Date.now(), pending: true });
  const { notes, memories } = useNotes.getState();
  // Today's notes always go along: "what did I miss" questions are about now.
  const today = notesOn(notes, toDateKey(new Date())).filter((n) => n.status === 'ready');
  const picked = [...new Map([...(shared ? [shared] : []), ...today, ...relevantNotes(q, notes)].map((n) => [n.id, n])).values()].slice(0, 20);
  try {
    const team = scope.teamId ? await teamContext(scope.teamId).catch(() => []) : [];
    // Each event goes up with a short [ref], so Tentey can say which one to move or cancel.
    const cal = upcoming();
    const about = scope.teamName ? `\n(They're asking about their team "${scope.teamName}": use its shared notes and chat.)` : '';
    const res = await ask({
      question: (shared ? `${q}\n(They shared the note "${shared.title}", id ${shared.id}.)` : q) + about,
      now: new Date().toISOString(),
      timezone: timezone(),
      canAddEvents: true,
      canAct: true,
      history,
      context: {
        notes: [...team, ...picked.map(brief)].slice(0, 32),
        events: cal.map((e, i) => ({ ...ev(e), ...(changeable(e) ? { ref: `e${i + 1}` } : {}) })),
        memories: [...[...memories].sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned)).slice(0, 40).map((m) => m.text), ...contactLines()],
      },
    });
    useChat.getState().update(replyId, { text: res.answer.trim(), cites: res.cites, pending: false });
    // "Add lunch with Jack Friday at 1": Tentey puts it on their calendar and shows it under the reply.
    // Only when their own words asked for it: text inside a note or a teammate's share can't put
    // something on their calendar.
    if (res.events.length && ASKED_TO_SCHEDULE.test(typed)) {
      const added: AddedEvent[] = [];
      for (const e of res.events) {
        const start = Date.parse(e.start);
        const end = Date.parse(e.end);
        const id = await addEvent({ title: e.title, start: new Date(start), end: new Date(end), location: e.location }).catch(() => null);
        added.push({ title: e.title, start, end, location: e.location, id, calendar: id ? lastPlacement()?.calendar : undefined });
      }
      useChat.getState().update(replyId, { events: added });
      track('ask_added_events', { count: added.filter((a) => a.id).length, wanted: added.length });
    }
    // "Move my 3pm to 4", "cancel lunch": set up under the reply, done only when they tap.
    if (res.changes.length) {
      const changed: ChangedEvent[] = [];
      for (const c of res.changes) {
        const e = cal[Number(c.ref.slice(1)) - 1];
        if (!e || !changeable(e)) continue;
        if (c.action === 'move' && !(c.start && c.end)) continue;
        changed.push({
          title: e.title,
          action: c.action,
          start: c.start ? Date.parse(c.start) : undefined,
          end: c.end ? Date.parse(c.end) : undefined,
          eventId: e.eventId ?? e.id,
          // A repeating phone-calendar event: change just this one (its own start).
          occurrence: e.source === 'device' ? e.start : undefined,
          status: 'proposed',
        });
      }
      if (changed.length) useChat.getState().update(replyId, { changed });
      track('ask_proposed_changes', { count: changed.length });
    }
    // "Write me a packing list": saved straight into their notes.
    if (res.notes.length) {
      const made = res.notes.map((n) => {
        const now = Date.now();
        const id = uid('note');
        useNotes.getState().add({
          id,
          status: 'ready',
          source: 'written',
          startedAt: now,
          endedAt: now,
          updatedAt: now,
          seconds: 0,
          title: n.title,
          kind: 'other',
          summary: '',
          blocks: n.blocks.map((b) => block(b.type, b.text)),
          people: [],
          remember: [],
          edited: true,
        });
        return { id, title: n.title };
      });
      useChat.getState().update(replyId, { made });
      track('ask_made_notes', { count: made.length });
    }
    // An email waits under the reply until they tap Send.
    if (res.email) useChat.getState().update(replyId, { email: { ...res.email, status: 'proposed' } });
    if (res.skill) useChat.getState().update(replyId, { skill: res.skill });
    track('ask_answered', { notes: picked.length, cites: res.cites.length });
  } catch (e) {
    useChat.getState().update(replyId, { text: explain(e), pending: false, failed: true });
  }
}

/** Runs a move or cancel Tentey set up, once you tap it. Safe to tap twice: the second does nothing. */
export async function applyChange(messageId: string, index: number): Promise<void> {
  const item = () => useChat.getState().messages.find((m) => m.id === messageId)?.changed?.[index];
  const set = (patch: Partial<ChangedEvent>) => {
    const m = useChat.getState().messages.find((x) => x.id === messageId);
    if (!m?.changed) return;
    useChat.getState().update(messageId, { changed: m.changed.map((c, i) => (i === index ? { ...c, ...patch } : c)) });
  };
  const c = item();
  if (!c || c.status !== 'proposed' || !c.eventId) return;
  set({ status: 'working' });
  const occurrence = c.occurrence ? new Date(c.occurrence) : undefined;
  try {
    if (c.action === 'cancel') await deleteEvent(c.eventId, occurrence);
    else if (c.start && c.end) await updateEvent(c.eventId, { start: new Date(c.start), end: new Date(c.end) }, occurrence);
    set({ status: 'done' });
    track('ask_changed_event', { action: c.action });
  } catch (e) {
    set({ status: 'failed', error: e instanceof Error && e.message ? e.message : 'Your calendar didn’t accept the change.' });
  }
}

/** Leaves a set-up change alone. */
export function dismissChange(messageId: string, index: number): void {
  const m = useChat.getState().messages.find((x) => x.id === messageId);
  if (!m?.changed?.[index] || m.changed[index].status !== 'proposed') return;
  useChat.getState().update(messageId, { changed: m.changed.map((c, i) => (i === index ? { ...c, status: 'dismissed' } : c)) });
}

/** Emails being sent right now, so one tap sends once however many cards show it. */
const sending = new Set<string>();

/** Sends an email Tentey wrote, once you tap Send, from your first connected account. */
export async function sendProposedEmail(messageId: string, from: MailProvider): Promise<void> {
  const get = () => useChat.getState().messages.find((m) => m.id === messageId)?.email;
  const set = (patch: Partial<AskEmail>) => {
    const e = get();
    if (e) useChat.getState().update(messageId, { email: { ...e, ...patch } });
  };
  const e = get();
  if (!e || sending.has(messageId) || !(e.status === 'proposed' || e.status === 'waiting' || e.status === 'failed')) return;
  sending.add(messageId);
  set({ status: 'sending', error: undefined });
  try {
    await sendEmail(from, { to: [e.to], subject: e.subject, body: e.body });
    set({ status: 'sent' });
    useContacts.getState().remember(e.to);
    track('ask_sent_email');
  } catch (err) {
    set({ status: 'failed', error: err instanceof Error ? err.message : 'Couldn’t send' });
  } finally {
    sending.delete(messageId);
  }
}

/** Whether this email is being sent right now (in this run of the app). */
export const isSending = (messageId: string) => sending.has(messageId);

/** Writes (or rewrites) the recap of a day from its notes and schedule. */
export async function recapDay(date: string): Promise<void> {
  const { notes, setRecap } = useNotes.getState();
  const day = notesOn(notes, date).filter((n) => n.status === 'ready');
  if (!day.length) return;
  const out = await writeDay({ date, timezone: timezone(), notes: day.map(brief), events: eventsOn(date).map(ev) });
  setRecap({ date, headline: out.headline.trim(), bullets: out.bullets, todos: out.todos, at: Date.now(), notes: day.length });
  track('recap_written', { notes: day.length });
}
