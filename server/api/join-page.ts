/**
 * GET /api/join-page?code=<code>: the HTML for tentey.com/join/<code>, with a link preview that names
 * the team. No session: it shows only what the link itself already lets someone see.
 */

import { teamByInvite } from '../lib/db.js';
import { invitePage } from '../lib/invitePage.js';

export const config = { maxDuration: 15 };

async function handle(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const code = url.searchParams.get('code') ?? '';
  const team = await teamByInvite(code).catch(() => null);
  return new Response(invitePage(code, team, url.origin), {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=60, s-maxage=300', 'X-Content-Type-Options': 'nosniff' },
  });
}

export default { fetch: handle };
