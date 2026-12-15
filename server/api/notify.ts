/**
 * POST /api/notify: someone just posted in a team thread. The server checks they wrote that message
 * and are in the team, then pushes it to every other member's phone.
 *
 * Request (JSON): { teamId, messageId }
 * Response: { ok: true }
 */

import { z } from 'zod';

import { dbReady, displayNames, isTeamMember, teamInfo, teamMessage } from '../lib/db.js';
import { guard, json, readJson, verifySession } from '../lib/http.js';
import { pushToTeam } from '../lib/push.js';

export const config = { maxDuration: 30 };

const NotifyRequest = z.object({ teamId: z.string().uuid(), messageId: z.string().uuid() });

async function handle(request: Request): Promise<Response> {
  const blocked = await guard(request, 30);
  if (blocked) return blocked;
  if (!dbReady()) return json(request, 503, { error: 'Team storage is not configured' });

  const read = await readJson(request, 2_000, NotifyRequest);
  if ('error' in read) return read.error;
  const { teamId, messageId } = read.data;

  const session = await verifySession(request);
  if (!session || !(await isTeamMember(teamId, session.id))) return json(request, 403, { error: 'Not in this team' });
  const message = await teamMessage(teamId, messageId);
  // Only the author can announce their own message, and only once it exists.
  if (!message || message.author !== session.id) return json(request, 404, { error: 'Message not found' });

  const [names, team] = await Promise.all([displayNames([session.id]), teamInfo(teamId)]);
  const who = names[session.id] ?? 'Someone';
  const body = message.note ? `Shared a note: ${message.note.title || 'Untitled'}` : message.body.replace(/\*\*/g, '');
  // A direct message reads like a text: just their name.
  await pushToTeam(teamId, session.id, team.dm ? who : `${who} in ${team.name}`, body, team.dm);
  return json(request, 200, { ok: true });
}

export default { fetch: handle };
