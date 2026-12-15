/**
 * POST /api/agent: someone in a team thread called an agent (@tentey, @recap or @draft). The server
 * checks they're in the team, reads the thread and the notes shared into it, and posts the agent's
 * reply into the thread, where every member sees it arrive live.
 *
 * Request (JSON): { teamId, messageId, about?, timezone? }  (messageId: the message with the @mention)
 * Response: { ok: true } once the reply (and the agent's emoji reaction, if any) is posted.
 */

import { agentContext, AgentDraft, agentPrompt, AgentRequest, calledAgent, threadText } from '../lib/agents.js';
import { brainFailure, brainReady, think } from '../lib/brain.js';
import { dbReady, displayNames, isTeamMember, postAgentMessage, postAgentReaction, teamName, teamThread } from '../lib/db.js';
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

  const rows = await teamThread(teamId, 60);
  const caller = rows.find((r) => r.id === messageId);
  // Only a person's own message can call an agent, so agents never call each other.
  if (!caller || caller.author !== session.id) return json(request, 404, { error: 'Message not found' });
  const agent = calledAgent(caller.body);
  if (!agent) return json(request, 400, { error: 'No agent was called' });

  const names = await displayNames(rows.flatMap((r) => (r.author ? [r.author] : [])));
  try {
    const draft = await think({
      schema: AgentDraft,
      system: [agentPrompt(agent, await teamName(teamId)), agentContext(about, timezone)],
      messages: [{ role: 'user', content: `${threadText(rows, names, messageId)}\n\nReply to the last message as @${agent}.` }],
      effort: 'low',
      maxTokens: 6_000,
      timeoutMs: 90_000,
    });
    const reply = draft.reply.trim().slice(0, 8000);
    // React first so it lands while the reply is still arriving; a failed reaction never blocks the reply.
    if (draft.react) await postAgentReaction(messageId, agent, draft.react).catch(() => {});
    // Called inside a pinned message's replies: answer there.
    if (reply) {
      await postAgentMessage(teamId, agent, reply, null, caller.reply_to ?? null);
      // Everyone hears it, the caller too: they may have put the phone down while it thought.
      const label = agent === 'tentey' ? 'Tentey' : agent === 'recap' ? 'Recap' : 'Draft';
      await pushToTeam(teamId, null, `${label} in ${await teamName(teamId)}`, reply.replace(/\*\*/g, '').replace(/\s+/g, ' '));
    }
    return json(request, 200, { ok: true });
  } catch (error) {
    const { status, body } = brainFailure(error, 'Agent');
    return json(request, status, body);
  }
}

export default { fetch: handle };
