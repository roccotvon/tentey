/**
 * POST /api/agent: someone in a team channel called one of the team's skills (with @name or the
 * Tentey button). The server checks they're in the team, reads that channel (and the notes shared
 * into it, nothing from other channels), and posts the skill's reply into the same channel, where
 * every member sees it arrive live.
 *
 * Skills work together: a reply can carry an event card (the team adds it to their calendars with
 * one tap) and can hand the next step to another skill, which then answers too. At most three
 * skills answer one message, and a skill never hands back to the one that handed to it.
 *
 * A skill sees the photos and PDFs sent in the channel, can look things up on the web before it
 * answers, can attach what it writes as a PDF, and can brief people one by one: a PDF each, with
 * a card of tasks that person taps Accept on to add to their own to-dos.
 *
 * Request (JSON): { teamId, messageId, agent?, about?, timezone? }
 *   messageId: the caller's own message the skill answers.
 *   agent: the skill's slug. Older builds leave it out and type @name in the message instead.
 * Response: { ok: true, answered: [slugs] } once every reply is posted.
 */

import type { z } from 'zod';

import { agentContext, AgentDraft, agentPrompt, AgentRequest, calledAgent, threadText } from '../lib/agents.js';
import { brainFailure, brainReady, canSeeFiles, think, webResearch } from '../lib/brain.js';
import { type Attachment, docPdf, type DocBlock, fileBlocks, pdfName, removeChatFiles, uploadChatFile } from '../lib/chatFiles.js';
import {
  addTeamSkill,
  channelName,
  dbReady,
  displayNames,
  dmBlocked,
  isTeamMember,
  postAgentMessage,
  postAgentReaction,
  removeAgentReaction,
  teamInfo,
  teamMessage,
  teamPeople,
  teamThread,
} from '../lib/db.js';
import { guard, json, readJson, verifySession } from '../lib/http.js';
import { pushToTeam } from '../lib/push.js';
import { roster, teamSkills, type Skill } from '../lib/skills.js';
import { zonedTime } from '../lib/time.js';

// Up to three skills answer in turn (a handoff), so this runs longer than one answer.
export const config = { maxDuration: 300 };

async function handle(request: Request): Promise<Response> {
  try {
    return await answer(request);
  } catch (error) {
    console.warn('agent failed', error instanceof Error ? error.message : error);
    return json(request, 503, { error: 'Couldn’t reach the team’s messages. Try again.' });
  }
}

async function answer(request: Request): Promise<Response> {
  const blocked = await guard(request, 12, { free: 'ask' });
  if (blocked) return blocked;
  if (!brainReady()) return json(request, 500, { error: 'Server has no text model key (XAI_API_KEY or ANTHROPIC_API_KEY)' });
  if (!dbReady()) return json(request, 503, { error: 'Team storage is not configured' });

  const read = await readJson(request, 10_000, AgentRequest);
  if ('error' in read) return read.error;
  const { teamId, messageId, about, timezone, client } = read.data;

  const session = await verifySession(request);
  if (!session || !(await isTeamMember(teamId, session.id))) return json(request, 403, { error: 'Not in this team' });

  const caller = await teamMessage(teamId, messageId);
  // Only a person's own message can call a skill; skills only reach each other through a handoff.
  if (!caller || caller.author !== session.id) return json(request, 404, { error: 'Message not found' });
  // A skill answers a message just sent, not one replayed later, and never into a DM with a block.
  if (Date.now() - Date.parse(caller.created_at) > 10 * 60_000) return json(request, 409, { error: 'That message is too old to answer. Ask again.' });
  if (await dmBlocked(teamId)) return json(request, 403, { error: 'You can’t message them' });
  const skills = (await teamSkills(teamId)).filter((s) => s.places.includes('chat'));
  const first = read.data.agent ?? calledAgent(caller.body, skills.map((s) => s.slug));
  let skill = skills.find((s) => s.slug === first);
  if (!skill) return json(request, 400, { error: first ? `This team has no @${first}` : 'No skill was called' });

  // The channel the caller wrote in (a reply sits in its parent's channel). Before the channels
  // migration the column doesn't exist, so the skill reads the whole team as it used to.
  const channelId = 'channel_id' in caller ? (caller.channel_id ?? null) : undefined;
  const replyTo = caller.reply_to ?? null;
  const [info, channelLabel] = await Promise.all([teamInfo(teamId), channelName(channelId)]);
  // A DM has no channels to speak of.
  const channel = info.dm ? null : channelLabel;
  // Only the caller's own words can make a new skill for the team: text in the thread or a
  // shared note (someone else's, or a meeting transcript) can't.
  const wantsSkill = /\b(skill|agent|assistant|bot)s?\b/i.test(caller.body);
  const team = info.dm ? 'a direct message between two people' : info.name;
  const answered: string[] = [];
  const began = Date.now();
  let answering = messageId;
  let ask = '';
  /** The 👀 the next skill puts on the message it was handed, taken off again if it fails. */
  let eyes: { message: string; skill: string } | null = null;

  try {
    for (let hop = 0; hop < 3 && skill; hop++) {
      const rows = await teamThread(teamId, 60, channelId);
      if (!rows.some((r) => r.id === answering)) rows.push(hop === 0 ? caller : { ...caller, id: answering });
      const [names, files, people] = await Promise.all([
        displayNames(rows.flatMap((r) => (r.author ? [r.author] : []))),
        // The photos and PDFs sent in this channel, for the skill to read (none if storage is off, or
        // when only Grok is set up: it would get the files' names and nothing else).
        canSeeFiles() ? fileBlocks(teamId, rows, answering).catch(() => []) : Promise.resolve([]),
        teamPeople(teamId).catch(() => []),
      ]);
      const others = roster(skills, skill.slug);
      const peopleLine = people.length ? `People in this chat (for briefings): ${people.map((p) => `@${p.username} (${p.name || p.username})`).join(', ')}.` : '';
      const transcript = `${threadText(rows, names, answering)}${peopleLine ? `\n\n${peopleLine}` : ''}`;
      // Without Claude there's no web search and the files can't be opened: say so up front, so the
      // skill neither promises a search nor guesses at a photo it can't see.
      const limits = canSeeFiles()
        ? ''
        : '\n\n(Right now you can’t search the web or open photos and PDFs: leave "look_up" null, and if a file in the chat matters, say you can only see its name.)';
      const instruction = `${ask || `Reply to the last message as ${skill.name}.`}${limits}`;
      let withFiles = files;
      const draftOnce = (extra: string) =>
        think({
          schema: AgentDraft,
          system: [agentPrompt(skill!, team, others), agentContext(about, timezone, channel, info.dm, client)],
          // The files go first, then the chat, then what to do: one user turn.
          messages: [{ role: 'user', content: [...withFiles, { type: 'text', text: `${transcript}${extra}\n\n${instruction}` }] }],
          effort: 'low',
          maxTokens: 8_000,
          hasFiles: withFiles.length > 0,
          // What's left of the function's 300 s, keeping room to post the answer.
          timeoutMs: Math.min(100_000, 270_000 - (Date.now() - began)),
        });
      let draft: z.infer<typeof AgentDraft>;
      try {
        draft = await draftOnce('');
      } catch (error) {
        // A file Claude couldn't take (too big, broken): answer without the files rather than not at all.
        if (!withFiles.length || Date.now() - began > 150_000) throw error;
        console.warn('[agent] failed with files, trying without', error instanceof Error ? error.message.slice(0, 200) : error);
        withFiles = [];
        draft = await draftOnce('\n\n(The photos and PDFs in this chat couldn’t be read just now; say so if they matter.)');
      }
      // It asked to look something up first: search the web, then answer again with what it found.
      if (canSeeFiles() && draft.look_up?.trim() && Date.now() - began < 120_000) {
        const found = await webResearch(draft.look_up.trim(), `${transcript.slice(-3_000)}\n\n${instruction}`, Math.min(60_000, 200_000 - (Date.now() - began)));
        const note = found
          ? `\n\nWeb results for "${draft.look_up.trim().slice(0, 200)}" (from a search just now; check them like any source, and say where facts came from):\n${found}`
          : `\n\nA web search for "${draft.look_up.trim().slice(0, 200)}" found nothing usable. Answer with what you have and say so; don't ask to look it up again.`;
        draft = { ...(await draftOnce(note)), look_up: null };
      }
      let reply = draft.reply.trim();
      const card = eventCard(draft.event, timezone);
      const doc = docNote(draft.doc, skill.name);
      // A doc they wanted as a PDF: attached to the same message.
      const docFiles: Attachment[] = [];
      if (doc && draft.doc?.as_pdf) {
        const file = await makePdf(teamId, { title: doc.title, summary: doc.summary, label: skill.name, meta: dateLine(timezone), blocks: doc.blocks as DocBlock[] }).catch(() => null);
        if (file) docFiles.push(file);
      }
      // A new skill the caller asked for: added to the team now, made by them.
      if (hop === 0 && wantsSkill && draft.new_skill?.name.trim()) {
        const made = await addTeamSkill(teamId, session.id, draft.new_skill).catch((e: unknown) => ({ error: e instanceof Error ? e.message : 'failed' }));
        if ('slug' in made) skills.push({ ...draft.new_skill, slug: made.slug, places: draft.new_skill.places.length ? draft.new_skill.places : ['chat', 'notes'] });
        else reply = `${reply}\n\nI couldn’t add that skill (${made.error}). You can make it in Team settings, then Skills.`.trim();
      }
      const target: Skill | undefined = hop < 2 && draft.handoff ? skills.find((s) => s.slug === draft.handoff!.skill.replace(/^@/, '').toLowerCase()) : undefined;
      const handing: Skill | undefined = target && !answered.includes(target.slug) && target.slug !== skill.slug ? target : undefined;
      // Nothing else to say but a handoff: say so, so the team sees where it went.
      if (!reply && !card && !doc && handing) reply = `Handing this to **@${handing.slug}**.`;
      reply = reply.slice(0, 8000);
      // React first so it lands while the reply is still arriving; a failed reaction never blocks the reply.
      if (hop === 0 && draft.react) await postAgentReaction(messageId, skill.slug, draft.react).catch(() => {});
      let posted: string | null = null;
      if (reply || card || doc) {
        // Called inside a message's replies: answer there. Otherwise in the caller's channel.
        posted = await postAgentMessage(teamId, skill.slug, reply || (card ? `Set up **${card.title}**.` : `Wrote **${doc!.title}**.`), doc, replyTo, replyTo ? null : (channelId ?? null), card, docFiles).catch(async (e: unknown) => {
          // Before the skills upgrade there's no card column, before the files upgrade no
          // attachments: post without them. Any other failure (a timeout that may have posted)
          // isn't retried, so nothing posts twice.
          const message = e instanceof Error ? e.message : '';
          if (!(card && /PGRST204|card/i.test(message)) && !(docFiles.length && /PGRST204|attachments/i.test(message))) throw e;
          await removeChatFiles(docFiles.map((f) => f.path));
          return postAgentMessage(teamId, skill!.slug, reply || (card ? `Set up **${card.title}**.` : `Wrote **${doc!.title}**.`), doc, replyTo, replyTo ? null : (channelId ?? null));
        });
        // Everyone hears it, the caller too: they may have put the phone down while it thought.
        await pushToTeam(teamId, null, info.dm ? skill.name : `${skill.name} in ${team}${channel ? ` #${channel}` : ''}`, (reply || card?.title || doc!.title).replace(/\*\*/g, '').replace(/\s+/g, ' '), info.dm);
      }
      // Briefings: one message per person, each with their PDF and a card of their tasks to accept.
      if (hop === 0 && draft.briefings.length) {
        const sent = await postBriefings(teamId, skill, draft.briefings, people, timezone, replyTo, replyTo ? null : (channelId ?? null));
        if (sent.length && !posted) posted = sent[0]!;
        if (sent.length) await pushToTeam(teamId, null, info.dm ? skill.name : `${skill.name} in ${team}${channel ? ` #${channel}` : ''}`, `Sent ${sent.length === 1 ? 'a briefing' : `${sent.length} briefings`} with tasks to accept`, info.dm);
      }
      answered.push(skill.slug);
      eyes = null;
      // Hand the next step to another skill: it answers after this one, in the same place. The
      // third answer never hands on, and with under ~100 s left there's no time for another.
      if (!handing || !posted || Date.now() - began > 170_000) break;
      const next: Skill = handing;
      ask = `${skill.name} handed this to you: "${draft.handoff!.request.replace(/"/g, "'").slice(0, 400)}". Do it as ${next.name}, replying to ${skill.name}'s message.`;
      answering = posted;
      skill = next;
      // The next skill reacts 👀 to the message it was handed: the team sees it's on it.
      await postAgentReaction(posted, next.slug, '👀').catch(() => {});
      eyes = { message: posted, skill: next.slug };
    }
    return json(request, 200, { ok: true, answered });
  } catch (error) {
    // Skills that already answered stay posted; the one that failed takes its 👀 back.
    if (eyes) await removeAgentReaction(eyes.message, eyes.skill, '👀').catch(() => {});
    const { status, body } = brainFailure(error, 'Agent');
    return answered.length ? json(request, 200, { ok: true, answered }) : json(request, status, body);
  }
}

/** Writes a doc as a PDF into the chat's files and describes it as an attachment. */
async function makePdf(teamId: string, d: { title: string; summary?: string; label?: string; meta?: string; blocks: DocBlock[] }): Promise<Attachment> {
  const { data, pages } = docPdf(d);
  const path = await uploadChatFile(teamId, data, 'application/pdf', 'pdf');
  return { kind: 'pdf', path, name: pdfName(d.title), mime: 'application/pdf', size: data.byteLength, pages };
}

/** "Thursday, December 18, 2026" in the caller's time zone, for a PDF's top line. */
function dateLine(timezone?: string): string {
  try {
    return new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', ...(timezone ? { timeZone: timezone } : {}) });
  } catch {
    return new Date().toDateString();
  }
}

type Briefing = z.infer<typeof AgentDraft>['briefings'][number];

/**
 * Posts each briefing as its own message: "@jon, your briefing", their PDF, and a card listing
 * their tasks that only they can accept (their app adds the tasks to their own to-dos). Someone
 * the skill named who isn't in the chat is skipped. Returns the ids of the messages posted.
 */
async function postBriefings(
  teamId: string,
  skill: Skill,
  briefings: Briefing[],
  people: { id: string; username: string; name: string }[],
  timezone: string | undefined,
  replyTo: string | null,
  channelId: string | null,
): Promise<string[]> {
  const posted: string[] = [];
  const seen = new Set<string>();
  for (const b of briefings.slice(0, 12)) {
    const who = people.find((p) => p.username.toLowerCase() === b.person.replace(/^@/, '').trim().toLowerCase());
    if (!who || seen.has(who.id)) continue;
    seen.add(who.id);
    const name = who.name || `@${who.username}`;
    const tasks = b.tasks
      .filter((t) => t.title.trim())
      .slice(0, 10)
      .map((t) => ({ title: t.title.trim().slice(0, 140), ...(/^\d{4}-\d{2}-\d{2}$/.test(t.due.trim()) ? { due: t.due.trim() } : {}) }));
    const blocks: DocBlock[] = [
      ...b.blocks.filter((x) => x.text.trim()).slice(0, 80).map((x) => ({ type: x.type, text: x.text.trim().slice(0, 2000) })),
      ...(tasks.length ? [{ type: 'h' as const, text: 'Your tasks' }, ...tasks.map((t) => ({ type: 'todo' as const, text: t.due ? `${t.title} (due ${t.due})` : t.title }))] : []),
    ];
    const title = b.title.trim().slice(0, 120) || `Briefing for ${name}`;
    const file = await makePdf(teamId, { title, summary: b.summary.trim().slice(0, 600), label: 'Briefing', meta: `For ${name} · ${dateLine(timezone)} · from ${skill.name}`, blocks }).catch(() => null);
    // The card column holds up to 4000 bytes: fewer tasks rather than none (they're all in the PDF too).
    while (tasks.length > 1 && Buffer.byteLength(JSON.stringify({ type: 'tasks', for: who.id, title: title.slice(0, 120), items: tasks })) > 3_600) tasks.pop();
    const card = tasks.length ? { type: 'tasks', for: who.id, title: title.slice(0, 120), items: tasks } : null;
    const body = `**@${who.username}**, your briefing${tasks.length ? `, with ${tasks.length === 1 ? 'a task' : `${tasks.length} tasks`} to accept` : ''}.`;
    const id = await postAgentMessage(teamId, skill.slug, body, null, replyTo, channelId, card, file ? [file] : []).catch(async (e: unknown) => {
      // Before the upgrades (no card or attachments column): the words alone, with the tasks
      // written out. Any other failure, a timeout that may have posted, isn't retried.
      if (!/PGRST204|card|attachments/i.test(e instanceof Error ? e.message : '')) return null;
      if (file) await removeChatFiles([file.path]);
      const list = tasks.map((t) => `- ${t.title}${t.due ? ` (due ${t.due})` : ''}`).join('\n');
      return postAgentMessage(teamId, skill.slug, `${body}\n\n${b.summary.trim().slice(0, 600)}${list ? `\n\n${list}` : ''}`, null, replyTo, channelId).catch(() => null);
    });
    if (id) posted.push(id);
  }
  return posted;
}

/** A doc a skill wrote, as the note card the chat shows (and anyone can save to their notes). */
function docNote(d: { title: string; summary: string; blocks: { type: string; text: string }[] } | null, by: string) {
  if (!d || !d.title.trim() || !d.blocks.some((b) => b.text.trim())) return null;
  const now = Date.now();
  return {
    id: `doc-${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    title: d.title.trim().slice(0, 120),
    summary: d.summary.trim().slice(0, 400),
    kind: 'other',
    startedAt: now,
    endedAt: now,
    people: [],
    blocks: d.blocks
      .filter((b) => b.text.trim())
      .slice(0, 120)
      .map((b, i) => ({ id: `b${i}`, type: b.type, text: b.text.trim().slice(0, 2000), ...(b.type === 'todo' ? { done: false } : {}) })),
    mergedFrom: [by],
  };
}

/** A valid event from a skill, as the card the app shows (times in UTC), or null. */
function eventCard(e: { title: string; start: string; end: string; location: string } | null, timezone?: string): { type: 'event'; title: string; start: string; end: string; location?: string } | null {
  if (!e || !e.title.trim()) return null;
  const start = zonedTime(e.start, timezone);
  if (Number.isNaN(start)) return null;
  const endMs = zonedTime(e.end, timezone);
  const end = Number.isNaN(endMs) || endMs <= start ? start + 30 * 60_000 : Math.min(endMs, start + 12 * 3_600_000);
  return { type: 'event', title: e.title.trim().slice(0, 120), start: new Date(start).toISOString(), end: new Date(end).toISOString(), ...(e.location.trim() ? { location: e.location.trim().slice(0, 160) } : {}) };
}

export default { fetch: handle };
