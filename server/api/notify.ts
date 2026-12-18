/**
 * POST /api/notify: someone just posted in a team thread. The server checks they wrote that message
 * and are in the team, then pushes it to every other member's phone.
 *
 * Or someone just reported a message: the server checks the report is theirs and new, then pushes
 * it to the app's admins (app_admins) so it's dealt with within a day.
 *
 * Request (JSON): { teamId, messageId } or { reportId }
 * Response: { ok: true }
 */

import { z } from 'zod';

import { adminIds, authorMessageCount, contentReport, dbReady, displayNames, isTeamMember, pendingMembers, teamInfo, teamMessage } from '../lib/db.js';
import { attachmentLine } from '../lib/chatFiles.js';
import { guard, json, readJson, verifySession } from '../lib/http.js';
import { pushToTeam, pushToUsers } from '../lib/push.js';

export const config = { maxDuration: 30 };

const NotifyRequest = z.union([z.object({ teamId: z.string().uuid(), messageId: z.string().uuid() }), z.object({ reportId: z.string().uuid() })]);

const REASON: Record<string, string> = { spam: 'Spam', harassment: 'Harassment', inappropriate: 'Inappropriate', other: 'Other' };

async function handle(request: Request): Promise<Response> {
  const blocked = await guard(request, 30, { daily: 'notify' });
  if (blocked) return blocked;
  if (!dbReady()) return json(request, 503, { error: 'Team storage is not configured' });

  const read = await readJson(request, 2_000, NotifyRequest);
  if ('error' in read) return read.error;
  const session = await verifySession(request);
  if (!session) return json(request, 401, { error: 'Sign in required' });

  if ('reportId' in read.data) {
    const report = await contentReport(read.data.reportId);
    // Only the person who filed it, and only right after.
    if (!report || report.reporter !== session.id || Date.now() - Date.parse(report.created_at) > 10 * 60_000) {
      return json(request, 404, { error: 'Report not found' });
    }
    const who = report.reported_agent ? `an agent (${report.reported_agent})` : 'a message';
    await pushToUsers(await adminIds(), `Report: ${REASON[report.reason] ?? report.reason}`, `On ${who}: ${(report.body_snapshot ?? '').replace(/\*\*/g, '')}`, { kind: 'report', report: report.id });
    return json(request, 200, { ok: true });
  }

  const { teamId, messageId } = read.data;
  if (!session || !(await isTeamMember(teamId, session.id))) return json(request, 403, { error: 'Not in this team' });
  const message = await teamMessage(teamId, messageId);
  // Only the author can announce their own message, and only once it exists.
  if (!message || message.author !== session.id) return json(request, 404, { error: 'Message not found' });

  const [names, team] = await Promise.all([displayNames([session.id]), teamInfo(teamId)]);
  const who = names[session.id] ?? 'Someone';
  const body = message.note ? `Shared a note: ${message.note.title || 'Untitled'}` : message.body.replace(/\*\*/g, '') || attachmentLine(message.attachments);
  // A direct message reads like a text: just their name.
  await pushToTeam(teamId, session.id, team.dm ? who : `${who} in ${team.name}`, body, team.dm);
  // Someone who hasn't accepted the chat yet hears about it once, on the first message, without
  // what it says: a request, not a stream of texts from a stranger.
  const waiting = await pendingMembers(teamId, session.id);
  if (waiting.length && (await authorMessageCount(teamId, session.id)) <= 1) {
    await pushToUsers(waiting, who, team.dm ? 'Sent you a message request' : `Added you to ${team.name}`, { url: team.dm ? `/dm/${teamId}` : `/team/${teamId}`, kind: team.dm ? 'dm' : 'team' });
  }
  return json(request, 200, { ok: true });
}

export default { fetch: handle };
