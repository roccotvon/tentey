/**
 * GET /api/invite-card?code=<code>: the 1200x630 picture in an invite link's preview. The team's
 * picture (or initials) and name in Tentey's serif, how many people are in it, and the Tentey mark.
 */

import { readFileSync } from 'node:fs';

import { ImageResponse } from '@vercel/og';
import type { ReactElement } from 'react';

import { inviteBanner } from '../lib/banner.js';
import { teamByInvite } from '../lib/db.js';
import { SERIF, SERIF_ITALIC } from '../lib/fonts.js';

export const config = { maxDuration: 15 };

/** Fonts decoded once per instance. Geist is the one @vercel/og ships, which it drops when given others. */
const fonts = [
  { name: 'Geist', data: readFileSync(new URL('./Geist-Regular.ttf', import.meta.resolve('@vercel/og'))), style: 'normal' as const, weight: 400 as const },
  { name: 'Serif', data: Buffer.from(SERIF, 'base64'), style: 'normal' as const, weight: 400 as const },
  { name: 'Serif', data: Buffer.from(SERIF_ITALIC, 'base64'), style: 'italic' as const, weight: 400 as const },
];

async function handle(request: Request): Promise<Response> {
  const code = new URL(request.url).searchParams.get('code') ?? '';
  const team = await teamByInvite(code).catch(() => null);
  // Only an inline JPEG (what the apps upload): never a URL the server would go and fetch.
  const photo = team?.photo?.startsWith('data:image/jpeg;base64,') ? team.photo : null;
  const card = inviteBanner({ name: team?.name ?? null, members: team?.members ?? 0, photo });
  return new ImageResponse(card as unknown as ReactElement, {
    width: 1200,
    height: 630,
    fonts,
    headers: { 'Cache-Control': 'public, max-age=300, s-maxage=3600' },
  });
}

export default { fetch: handle };
