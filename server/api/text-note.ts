/**
 * POST /api/text-note: texts a finished note's recap (title, summary, action items) to the phone
 * linked to your account. The app calls it after a meeting when "Text me my recaps" is on.
 *
 * Request: { id }   (the note must already be synced to the cloud)
 * Response: { sent: boolean, reason?: 'not_linked' | 'not_found' }
 */

import { z } from 'zod';

import { dbReady, linkByUser, noteById } from '../lib/db.js';
import { guard, json, readJson, verifySession } from '../lib/http.js';
import { sendblueReady, sendText } from '../lib/sendblue.js';
import { recapText } from '../lib/texting.js';

const Body = z.object({ id: z.string().min(1).max(120) });

async function handle(request: Request): Promise<Response> {
  const blocked = await guard(request, 10, { daily: 'text' });
  if (blocked) return blocked;
  if (!sendblueReady() || !dbReady()) return json(request, 500, { error: 'Texting isn’t set up on the server' });
  const read = await readJson(request, 2_000, Body);
  if ('error' in read) return read.error;
  const session = await verifySession(request);
  if (!session) return json(request, 401, { error: 'Sign in required' });
  const link = await linkByUser(session.id);
  if (!link?.phone) return json(request, 200, { sent: false, reason: 'not_linked' });
  const note = await noteById(session.id, read.data.id);
  if (!note) return json(request, 200, { sent: false, reason: 'not_found' });
  return json(request, 200, { sent: await sendText(link.phone, recapText(note)) });
}

export default { fetch: handle };
