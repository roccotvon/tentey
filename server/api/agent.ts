/**
 * POST /api/agent: someone in a team channel called an agent (Tentey, Recap or Draft) from the
 * Tentey button. The server checks they're in the team, reads that channel (and the notes shared
 * into it, nothing from other channels), and posts the agent's reply into the same channel, where
 * every member sees it arrive live.
 *
 * Request (JSON): { teamId, messageId, agent?, about?, timezone? }
 *   messageId: the caller's own message the agent answers.
 *   agent: 'tentey' | 'recap' | 'draft'. Older builds leave it out and type @name in the message,
 *   which still works as a fallback.
 * Response: { ok: true } once the reply (and the agent's emoji reaction, if any) is posted.
 */

import { agentContext, AgentDraft, agentPrompt, AgentRequest, AGENTS, calledAgent, threadText } from '../lib/agents.js';
import { brainFailure, brainReady, think } from '../lib/brain.js';
import { channelName, dbReady, displayNames, isTeamMember, postAgentMessage, postAgentReaction, teamMessage, teamName, teamThread } from '../lib/db.js';
import { guard, json, readJson, verifySession } from '../lib/http.js';
import { pushToTeam } from '../lib/push.js';

export const config = { maxDuration: 120 };

async function handle(request: Request): Promise<Response> {
  const blocked = await guard(request, 12, { free: 'ask' });
  if (blocked) return blocked;
  if (!brainReady()) return json(request, 500, { error: 'Server has no text model key (XAI_API_KEY or ANTHROPIC_API_KEY)' });
  if (!dbReady()) return json(request, 503, { error: 'Team storage is not configured' });

  const read = await readJson(request, 10_000, AgentRequest);
  if ('error' in read) return read.error;
  const { teamId, messageId, about, timezone } = read.data;

  const session = await verifySession(request);
  if (!session || !(await isTeamMember(teamId, session.id))) return json(request, 403, { error: 'Not in this team' });

  const caller = await teamMessage(teamId, messageId);
  // Only a person's own message can call an agent, so agents never call each other.
  if (!caller || caller.author !== session.id) return json(request, 404, { error: 'Message not found' });
  const agent = read.data.agent ?? calledAgent(caller.body);
  if (!agent) return json(request, 400, { error: 'No agent was called' });

  // The channel the caller wrote in (a reply sits in its parent's channel). Before the channels
  // migration the column doesn't exist, so the agent reads the whole team as it used to.
  const channelId = 'channel_id' in caller ? (caller.channel_id ?? null) : undefined;
  const [rows, team, channel] = await Promise.all([teamThread(teamId, 60, channelId), teamName(teamId), channelName(channelId)]);
  if (!rows.some((r) => r.id === caller.id)) rows.push(caller);

  const names = await displayNames(rows.flatMap((r) => (r.author ? [r.author] : [])));
  try {
    const draft = await think({
      schema: AgentDraft,
      system: [agentPrompt(agent, team), agentContext(about, timezone, channel)],
      messages: [{ role: 'user', content: `${threadText(rows, names, messageId)}\n\nReply to the last message as ${AGENTS[agent].name}.` }],
      effort: 'low',
      maxTokens: 6_000,
      timeoutMs: 90_000,
    });
    const reply = draft.reply.trim().slice(0, 8000);
    // React first so it lands while the reply is still arriving; a failed reaction never blocks the reply.
    if (draft.react) await postAgentReaction(messageId, agent, draft.react).catch(() => {});
    // Called inside a message's replies: answer there. Otherwise in the caller's channel.
    if (reply) {
      await postAgentMessage(teamId, agent, reply, null, caller.reply_to ?? null, caller.reply_to ? null : (channelId ?? null));
      // Everyone hears it, the caller too: they may have put the phone down while it thought.
      await pushToTeam(teamId, null, `${AGENTS[agent].name} in ${team}${channel ? ` #${channel}` : ''}`, reply.replace(/\*\*/g, '').replace(/\s+/g, ' '));
    }
    return json(request, 200, { ok: true });
  } catch (error) {
    const { status, body } = brainFailure(error, 'Agent');
    return json(request, status, body);
  }
}

export default { fetch: handle };
