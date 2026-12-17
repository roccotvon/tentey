/**
 * POST /api/merge: someone just shared a meeting note into a team thread. If a teammate already
 * shared their own recording of the same time window, Tentey reasons over both and, when they're
 * truly the same meeting, posts one combined note (every action item once, disagreements called
 * out). Called by the app after every share; does nothing when there's no overlap.
 *
 * Request (JSON): { teamId, messageId }
 * Response: { merged: boolean }
 */

import { brainFailure, brainReady, think } from '../lib/brain.js';
import { dbReady, displayNames, dmBlocked, isTeamMember, postAgentMessage, teamThread } from '../lib/db.js';
import { guard, json, readJson, verifySession } from '../lib/http.js';
import { MERGE_TEAM_PROMPT, MergeDraft, mergedNote, mergeInput, MergeRequest, overlapping } from '../lib/merge.js';

export const config = { maxDuration: 120 };

async function handle(request: Request): Promise<Response> {
  const blocked = await guard(request, 12, { free: 'ask' });
  if (blocked) return blocked;
  if (!brainReady()) return json(request, 500, { error: 'Server has no text model key (XAI_API_KEY or ANTHROPIC_API_KEY)' });
  if (!dbReady()) return json(request, 503, { error: 'Team storage is not configured' });

  const read = await readJson(request, 10_000, MergeRequest);
  if ('error' in read) return read.error;
  const { teamId, messageId } = read.data;

  const session = await verifySession(request);
  if (!session || !(await isTeamMember(teamId, session.id))) return json(request, 403, { error: 'Not in this team' });
  if (await dmBlocked(teamId)) return json(request, 403, { error: 'You can’t message them' });

  const rows = await teamThread(teamId, 120);
  const shared = rows.find((r) => r.id === messageId);
  if (!shared?.note || shared.author !== session.id) return json(request, 404, { error: 'Shared note not found' });

  // The closest earlier recording of the same window by someone else, if any.
  const other = overlapping(rows, shared).sort(
    (a, b) => Math.abs((a.note?.startedAt ?? 0) - (shared.note?.startedAt ?? 0)) - Math.abs((b.note?.startedAt ?? 0) - (shared.note?.startedAt ?? 0)),
  )[0];
  if (!other?.note || !other.author) return json(request, 200, { merged: false });
  // Already combined these two? Don't post it twice.
  if (rows.some((r) => r.agent === 'tentey' && (r.note as { mergedIds?: string[] } | null)?.mergedIds?.includes(shared.id) && (r.note as { mergedIds?: string[] }).mergedIds?.includes(other.id))) {
    return json(request, 200, { merged: false });
  }

  const names = await displayNames([shared.author, other.author]);
  const me = names[shared.author] ?? 'Someone';
  const them = names[other.author] ?? 'a teammate';
  try {
    const d = await think({
      schema: MergeDraft,
      system: MERGE_TEAM_PROMPT,
      messages: [{ role: 'user', content: mergeInput(other.note, them, shared.note, me) }],
      // Deciding "same meeting?" and settling disagreements needs real reasoning.
      effort: 'medium',
      maxTokens: 12_000,
      timeoutMs: 100_000,
    });
    if (!d.sameMeeting) return json(request, 200, { merged: false });
    const note = { ...mergedNote(d, other.note, shared.note, [them, me]), mergedIds: [other.id, shared.id] };
    const body =
      `${them} and ${me} both recorded this meeting, so here's one note from both recordings.` +
      (d.differences.length ? ` The recordings differ on ${d.differences.length === 1 ? 'one thing' : `${d.differences.length} things`}, listed at the bottom.` : '');
    await postAgentMessage(teamId, 'tentey', body, note, null, (shared as { channel_id?: string | null }).channel_id ?? null);
    return json(request, 200, { merged: true });
  } catch (error) {
    const { status, body } = brainFailure(error, 'Merge');
    return json(request, status, body);
  }
}

export default { fetch: handle };
