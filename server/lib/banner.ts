/**
 * The 1200x630 pictures that show when a Tentey link is pasted into Messages, WhatsApp, Slack, X or
 * LinkedIn: one for an invite (the team's picture and name) and one for the site. Plain objects in
 * the shape satori reads, so there's no JSX step; kept free of other imports so a local script can
 * render the site's copy to a PNG with the same code.
 */

type Style = Record<string, string | number>;
type Child = Node | string | null | false;
export type Node = { type: string; props: { style?: Style; src?: string; width?: number; height?: number; children?: Child | Child[] }; key: null };

const h = (type: string, props: Node['props'], ...children: Child[]): Node => ({
  type,
  props: { ...props, children: children.length === 1 ? children[0] : children.filter((c) => c !== null && c !== false) },
  key: null,
});
const box = (style: Style, ...children: Child[]) => h('div', { style: { display: 'flex', ...style } }, ...children);

export const INK = '#111110';
const INK2 = '#62625d';
const INK3 = '#9a9993';
const PAPER = '#F4F2EE';
const LINE = 'rgba(17,17,15,0.09)';

/** Tentey's tent, as a picture satori can draw. */
const TENT = 'M47.6 1.7C48.8 0.3 51.2 0.3 52.4 1.7Q77 30 99.6 60.7C100.3 61.7 99.9 63 98.8 63.4L64.6 79.3C63.8 79.7 62.9 79.3 62.7 78.4L50 26L37.3 78.4C37.1 79.3 36.2 79.7 35.4 79.3L1.2 63.4C0.1 63 -0.3 61.7 0.4 60.7Q23 30 47.6 1.7Z';
const tent = (size: number, fill: string) =>
  h('img', {
    src: `data:image/svg+xml;base64,${btoa(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="-1 -1 102 82"><path fill="${fill}" d="${TENT}"/></svg>`)}`,
    width: size,
    height: Math.round(size * 0.8),
  });

/** The tent on a black tile, the app icon. */
const appTile = (size: number) => box({ width: size, height: size, borderRadius: size * 0.27, background: INK, alignItems: 'center', justifyContent: 'center' }, tent(size * 0.52, '#ffffff'));

const brand = (right: string) =>
  box(
    { alignItems: 'center', justifyContent: 'space-between', width: '100%' },
    box({ alignItems: 'center', gap: 16 }, appTile(52), box({ fontSize: 34, color: INK, letterSpacing: -0.5 }, 'Tentey')),
    box({ fontSize: 24, color: INK3, letterSpacing: 0.2 }, right),
  );

const eyebrow = (text: string) => box({ fontSize: 22, color: INK3, letterSpacing: 4, textTransform: 'uppercase' }, text);

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('') || 'T';

/** A headline that shrinks for long team names, so it never runs off the card. */
const fit = (text: string, big: number) => (text.length > 26 ? big * 0.6 : text.length > 12 ? big * 0.8 : big);

/* ---------- An invite ---------- */

export type InviteBanner = { name: string | null; members: number; photo: string | null };

export function inviteBanner({ name, members, photo }: InviteBanner): Node {
  const team = name ?? 'a team on Tentey';
  const size = fit(team, 104);
  const people = members > 1 ? `${members} people are already in it` : 'Chat, meeting notes and agents, together';

  // The team's picture (or its initials) on a tilted white card, a black chat bubble tucked behind it.
  const face = photo
    ? h('img', { src: photo, width: 248, height: 248, style: { borderRadius: 56, objectFit: 'cover' } })
    : box({ width: 248, height: 248, borderRadius: 56, background: '#ECEAE4', alignItems: 'center', justifyContent: 'center', fontSize: 104, fontFamily: 'Serif', color: INK }, initials(team));

  const art = box(
    { position: 'relative', width: 380, height: 380, alignItems: 'center', justifyContent: 'center' },
    box(
      { padding: 16, borderRadius: 72, background: '#ffffff', boxShadow: '0 30px 60px rgba(17,17,15,0.14), 0 0 0 1px rgba(17,17,15,0.06)', transform: 'rotate(4deg)', marginTop: 30, marginLeft: 40 },
      face,
    ),
    box(
      { position: 'absolute', left: -10, top: 22, padding: '16px 24px', borderRadius: 30, background: INK, color: '#ffffff', fontSize: 25, transform: 'rotate(-6deg)', alignItems: 'center', gap: 12, boxShadow: '0 14px 30px rgba(17,17,15,0.22)' },
      tent(24, '#ffffff'),
      'You’re invited',
    ),
  );

  return box(
    { width: '100%', height: '100%', flexDirection: 'column', justifyContent: 'space-between', background: PAPER, padding: '64px 72px 56px', fontFamily: 'Geist' },
    box(
      { flex: 1, alignItems: 'center', justifyContent: 'space-between', gap: 40 },
      box(
        { flexDirection: 'column', gap: 18, maxWidth: 640 },
        eyebrow('Team invite'),
        box(
          { flexDirection: 'column', fontFamily: 'Serif', color: INK, lineHeight: 0.98, letterSpacing: -1 },
          box({ fontSize: size }, 'Join'),
          box({ fontSize: size, fontStyle: 'italic' }, team),
        ),
        box({ fontSize: 28, color: INK2, marginTop: 6 }, people),
      ),
      art,
    ),
    box({ height: 1, background: LINE, width: '100%', marginBottom: 28 }),
    brand('tentey.com'),
  );
}

/* ---------- The site ---------- */

const bubble = (text: string, mine = false) =>
  box({ alignSelf: mine ? 'flex-end' : 'flex-start', padding: '12px 18px', borderRadius: 22, background: mine ? INK : '#F1EFEA', color: mine ? '#ffffff' : INK, fontSize: 19, maxWidth: 330 }, text);

export function siteBanner(): Node {
  // A small Tentey window: a team chat where a meeting landed as a note, a task, and an agent's answer.
  const window = box(
    { flexDirection: 'column', width: 470, borderRadius: 28, background: '#ffffff', boxShadow: '0 40px 80px rgba(17,17,15,0.16), 0 0 0 1px rgba(17,17,15,0.07)', overflow: 'hidden', transform: 'rotate(2.5deg)' },
    box(
      { alignItems: 'center', gap: 12, padding: '18px 22px', borderBottom: `1px solid ${LINE}` },
      box({ width: 34, height: 34, borderRadius: 10, background: '#ECEAE4', alignItems: 'center', justifyContent: 'center', fontSize: 15, color: INK }, 'S'),
      box({ flexDirection: 'column' }, box({ fontSize: 19, color: INK }, 'Sales'), box({ fontSize: 14, color: INK3 }, 'Alex, Jordan and you')),
    ),
    box(
      { flexDirection: 'column', gap: 12, padding: '20px 22px 24px' },
      box(
        { flexDirection: 'column', gap: 4, padding: '14px 16px', borderRadius: 18, border: `1px solid ${LINE}` },
        box({ fontSize: 13, color: INK3, letterSpacing: 1.6, textTransform: 'uppercase' }, 'Meeting notes'),
        box({ fontSize: 20, color: INK }, 'Atlas pricing call'),
        box({ fontSize: 15, color: INK2 }, '3 decisions · 2 action items'),
      ),
      bubble('@recap what’s still open?', true),
      box(
        { alignItems: 'center', gap: 12, padding: '12px 16px', borderRadius: 18, border: `1px solid ${LINE}` },
        box({ width: 20, height: 20, borderRadius: 10, border: `2px solid ${INK3}` }),
        box({ flexDirection: 'column' }, box({ fontSize: 18, color: INK }, 'Send Atlas the revised quote'), box({ fontSize: 14, color: INK3 }, 'Alex · Due Friday')),
      ),
    ),
  );

  return box(
    { width: '100%', height: '100%', flexDirection: 'column', justifyContent: 'space-between', background: PAPER, padding: '64px 72px 56px', fontFamily: 'Geist' },
    box(
      { flex: 1, alignItems: 'center', justifyContent: 'space-between', gap: 30 },
      box(
        { flexDirection: 'column', gap: 22, maxWidth: 560 },
        eyebrow('Free and open source'),
        box(
          { flexDirection: 'column', fontFamily: 'Serif', color: INK, fontSize: 98, lineHeight: 0.98, letterSpacing: -1.5 },
          box({}, 'The new way'),
          box({ fontStyle: 'italic' }, 'your team talks.'),
        ),
        box({ fontSize: 27, color: INK2, lineHeight: 1.35 }, 'Team chat, meeting notes and agents in every thread.'),
      ),
      window,
    ),
    box({ height: 1, background: LINE, width: '100%', marginBottom: 28 }),
    brand('iPhone · Windows · tentey.com'),
  );
}
