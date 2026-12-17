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
 * Request (JSON): { teamId, messageId, agent?, about?, timezone? }
 *   messageId: the caller's own message the skill answers.
 *   agent: the skill's slug. Older builds leave it out and type @name in the message instead.
 * Response: { ok: true, answered: [slugs] } once every reply is posted.
 */

import type { z } from 'zod';

import { agentContext, AgentDraft, agentPrompt, AgentRequest, calledAgent, threadText } from '../lib/agents.js';
import { brainFailure, brainReady, think } from '../lib/brain.js';
import { addTeamSkill, channelName, dbReady, displayNames, dmBlocked, isTeamMember, postAgentMessage, postAgentReaction, removeAgentReaction, teamInfo, teamMessage, teamThread } from '../lib/db.js';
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
      const names = await displayNames(rows.flatMap((r) => (r.author ? [r.author] : [])));
      const others = roster(skills, skill.slug);
      const draft: z.infer<typeof AgentDraft> = await think({
        schema: AgentDraft,
        system: [agentPrompt(skill, team, others), agentContext(about, timezone, channel, info.dm, client)],
        messages: [{ role: 'user', content: `${threadText(rows, names, answering)}\n\n${ask || `Reply to the last message as ${skill.name}.`}` }],
        effort: 'low',
        maxTokens: 6_000,
        // What's left of the function's 300 s, keeping room to post the answer.
        timeoutMs: Math.min(90_000, 270_000 - (Date.now() - began)),
      });
      let reply = draft.reply.trim();
      const card = eventCard(draft.event, timezone);
      const doc = docNote(draft.doc, skill.name);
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
        posted = await postAgentMessage(teamId, skill.slug, reply || (card ? `Set up **${card.title}**.` : `Wrote **${doc!.title}**.`), doc, replyTo, replyTo ? null : (channelId ?? null), card).catch(async (e: unknown) => {
          // Before the skills upgrade there's no card column: post the words alone. Any other
          // failure (a timeout that may have posted) isn't retried, so nothing posts twice.
          if (!card || !/PGRST204|card/i.test(e instanceof Error ? e.message : '')) throw e;
          return postAgentMessage(teamId, skill!.slug, reply || `Set up **${card.title}**.`, doc, replyTo, replyTo ? null : (channelId ?? null));
        });
        // Everyone hears it, the caller too: they may have put the phone down while it thought.
        await pushToTeam(teamId, null, info.dm ? skill.name : `${skill.name} in ${team}${channel ? ` #${channel}` : ''}`, (reply || card?.title || doc!.title).replace(/\*\*/g, '').replace(/\s+/g, ' '), info.dm);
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
