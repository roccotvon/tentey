/**
 * GET /api/note-page?code=<code>: the HTML for tentey.com/n/<code>. No session: it shows only the note's
 * title and who shared it. The note itself opens in the app, for someone signed in.
 */

import { noteLinkPreview } from '../lib/db.js';
import { notePage } from '../lib/notePage.js';

export const config = { maxDuration: 15 };

async function handle(request: Request): Promise<Response> {
  const code = new URL(request.url).searchParams.get('code') ?? '';
  const link = await noteLinkPreview(code).catch(() => null);
  return new Response(notePage(code, link), {
    status: link ? 200 : 404,
    // Short cache: turning a link off should stop the page saying what the note was called.
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=30, s-maxage=60', 'X-Content-Type-Options': 'nosniff' },
  });
}

export default { fetch: handle };
