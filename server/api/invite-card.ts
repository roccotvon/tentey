/**
 * GET /api/invite-card?code=<code>: the 1200x630 picture in an invite link's preview. The team's
 * picture (or initials), its name and how many people are in it, on Tentey's plain white card.
 */

import { ImageResponse } from '@vercel/og';
import type { ReactElement } from 'react';

import { teamByInvite } from '../lib/db.js';

export const config = { maxDuration: 15 };

type Style = Record<string, string | number>;
type Child = Node | string | null;
type Node = { type: string; props: { style?: Style; src?: string; width?: number; height?: number; children?: Child | Child[] }; key: null };

/** satori takes React-shaped objects, so no JSX build step is needed. */
const h = (type: string, props: Node['props'], ...children: Child[]): Node => ({ type, props: { ...props, children: children.length === 1 ? children[0] : children }, key: null });

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('') || 'T';

async function handle(request: Request): Promise<Response> {
  const code = new URL(request.url).searchParams.get('code') ?? '';
  const team = await teamByInvite(code).catch(() => null);
  const name = team?.name ?? 'a team';
  const people = team && team.members > 0 ? `${team.members} ${team.members === 1 ? 'person' : 'people'} on Tentey` : 'On Tentey';
  const site = 'https://tentey.com';

  // Only an inline JPEG (what the app uploads): never a URL the server would go and fetch.
  const avatar = team?.photo?.startsWith('data:image/jpeg;base64,')
    ? h('img', { src: team.photo, width: 200, height: 200, style: { borderRadius: 52, objectFit: 'cover' } })
    : h('div', { style: { width: 200, height: 200, borderRadius: 52, background: '#EDEDE8', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 84, fontWeight: 600, color: '#111110' } }, team ? initials(team.name) : 'T');

  const card = h(
    'div',
    { style: { width: '100%', height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', background: '#FAFAF8', padding: 72, fontFamily: 'Geist' } },
    h(
      'div',
      { style: { display: 'flex', flex: 1, alignItems: 'center', gap: 56 } },
      avatar,
      h(
        'div',
        { style: { display: 'flex', flexDirection: 'column', gap: 14, maxWidth: 760 } },
        h('div', { style: { fontSize: 34, color: '#6B6B66' } }, 'You’re invited to join'),
        h('div', { style: { fontSize: name.length > 22 ? 64 : 84, fontWeight: 600, color: '#111110', lineHeight: 1.05, letterSpacing: -2 } }, name),
        h('div', { style: { fontSize: 32, color: '#6B6B66' } }, people),
      ),
    ),
    h(
      'div',
      { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between' } },
      h('div', { style: { display: 'flex', alignItems: 'center', gap: 16 } }, h('img', { src: `${site}/icon.png`, width: 56, height: 56, style: { borderRadius: 14 } }), h('div', { style: { fontSize: 36, fontWeight: 600, color: '#111110' } }, 'Tentey')),
      h('div', { style: { fontSize: 28, color: '#6B6B66' } }, 'Meeting notes, a team chat and agents'),
    ),
  );

  return new ImageResponse(card as unknown as ReactElement, {
    width: 1200,
    height: 630,
    headers: { 'Cache-Control': 'public, max-age=300, s-maxage=3600' },
  });
}

export default { fetch: handle };
