/**
 * The page behind tentey.com/join/<code>. tentey.com rewrites that path here (site/vercel.json) so the
 * link preview in Messages, WhatsApp or Slack can name the team and show its banner. With the app
 * installed, iOS opens the app instead of this page; everywhere else it says who's inviting you,
 * offers the download that fits this device, and opens the invite once Tentey is there.
 */

import type { InviteTeam } from './db.js';
import { BETA, DOWNLOADS } from './get.js';

/** Where "get the app" links go from pages that don't know the device: the beta until the App Store listing is live. */
export const GET_TENTEY = DOWNLOADS.iphone.live ? DOWNLOADS.iphone.url : BETA;

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

/** Invite codes are letters and digits; anything else never goes into a link on this page. */
const validCode = (code: string) => /^[A-Za-z0-9]{6,32}$/.test(code);

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('') || 'T';

const TENT = '<svg viewBox="-1 -1 102 82" aria-hidden="true"><path fill="currentColor" d="M47.6 1.7C48.8 0.3 51.2 0.3 52.4 1.7Q77 30 99.6 60.7C100.3 61.7 99.9 63 98.8 63.4L64.6 79.3C63.8 79.7 62.9 79.3 62.7 78.4L50 26L37.3 78.4C37.1 79.3 36.2 79.7 35.4 79.3L1.2 63.4C0.1 63 -0.3 61.7 0.4 60.7Q23 30 47.6 1.7Z"/></svg>';
const APPLE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M16.4 12.6c0-2.4 2-3.6 2.1-3.7-1.1-1.7-2.9-1.9-3.5-1.9-1.5-.2-2.9.9-3.7.9-.8 0-1.9-.9-3.2-.8-1.6 0-3.1 1-4 2.4-1.7 3-.4 7.4 1.2 9.8.8 1.2 1.8 2.5 3 2.4 1.2 0 1.7-.8 3.1-.8 1.5 0 1.9.8 3.2.8 1.3 0 2.1-1.2 2.9-2.4.9-1.4 1.3-2.7 1.3-2.8 0 0-2.4-1-2.4-3.9ZM14 5.5c.7-.8 1.1-1.9 1-3-.9 0-2.1.6-2.8 1.4-.6.7-1.2 1.8-1 2.9 1 .1 2.1-.5 2.8-1.3Z"/></svg>';
const WINDOWS = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M3 5.5 10.4 4.5v7H3Zm8.3-1.1L21 3v8.5h-9.7ZM3 12.5h7.4v7L3 18.5Zm8.3 0H21V21l-9.7-1.4Z"/></svg>';
const ARROW = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M5 12h14M13 6l6 6-6 6"/></svg>';

export function invitePage(rawCode: string, team: InviteTeam | null, api: string): string {
  const ok = validCode(rawCode);
  const code = ok ? rawCode : '';
  if (!ok) team = null;
  const title = team ? `Join ${team.name} on Tentey` : 'Join a team on Tentey';
  const people = team && team.members > 1 ? `${team.members} people are already in it. ` : '';
  const description = team ? `${people}Team chat, meeting notes and agents in every thread.` : 'Team chat, meeting notes and agents in every thread.';
  const image = `${api}/api/invite-card?code=${encodeURIComponent(code)}`;
  const photo = team?.photo?.startsWith('data:image/jpeg;base64,') ? team.photo : null;
  const open = `tentey://join/${esc(code)}`;
  const iphone = DOWNLOADS.iphone.live ? { href: DOWNLOADS.iphone.url, label: DOWNLOADS.iphone.label } : { href: BETA, label: 'Join the iPhone beta' };
  const windows = DOWNLOADS.windows.live ? { href: DOWNLOADS.windows.url, label: DOWNLOADS.windows.label } : null;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(description)}" />
  <meta name="theme-color" content="#f4f2ee" />
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="Tentey" />
  <meta property="og:title" content="${esc(title)}" />
  <meta property="og:description" content="${esc(description)}" />
  <meta property="og:url" content="https://tentey.com/join/${esc(code)}" />
  <meta property="og:image" content="${esc(image)}" />
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />
  <meta property="og:image:alt" content="${esc(title)}" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${esc(title)}" />
  <meta name="twitter:description" content="${esc(description)}" />
  <meta name="twitter:image" content="${esc(image)}" />
  <meta name="robots" content="noindex" />
  <link rel="icon" type="image/svg+xml" href="/favicon.svg?v=4" />
  <link rel="apple-touch-icon" href="/apple-touch-icon.png?v=4" />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600&family=Instrument+Serif:ital@0;1&display=swap" rel="stylesheet" />
  <style>
    :root { --ink: #111110; --ink2: #62625d; --ink3: #9a9993; --paper: #f4f2ee; --line: rgba(17,17,15,.09); --ease: cubic-bezier(.22,1,.36,1); }
    * { box-sizing: border-box; }
    html, body { margin: 0; min-height: 100%; }
    body { min-height: 100svh; display: flex; flex-direction: column; background: var(--paper); color: var(--ink); font: 400 16px/1.5 Geist, system-ui, sans-serif; -webkit-font-smoothing: antialiased; }
    a { color: inherit; }
    [hidden] { display: none !important; }
    .top { display: flex; align-items: center; justify-content: space-between; width: min(1080px, 100% - 40px); margin: 22px auto 0; }
    .brand { display: inline-flex; align-items: center; gap: 10px; font-weight: 600; font-size: 17px; letter-spacing: -.01em; text-decoration: none; }
    .brand i { display: grid; place-items: center; width: 30px; height: 30px; border-radius: 9px; background: var(--ink); color: #fff; }
    .brand i svg { width: 16px; }
    .top a.site { font-size: 14px; color: var(--ink2); text-decoration: none; }
    .top a.site:hover { color: var(--ink); }
    main { flex: 1; display: grid; place-items: center; padding: 40px 20px 64px; }
    .card { width: min(520px, 100%); text-align: center; animation: rise .5s var(--ease) both; }
    @keyframes rise { from { opacity: 0; transform: translateY(10px); } }
    .face { position: relative; display: inline-grid; place-items: center; width: 96px; height: 96px; margin-bottom: 28px; border-radius: 28px; background: #ebe9e3; box-shadow: 0 0 0 6px #fff, 0 18px 40px rgba(17,17,15,.14); font: 400 40px/1 'Instrument Serif', Georgia, serif; }
    .face img { width: 100%; height: 100%; object-fit: cover; border-radius: inherit; }
    .face b { position: absolute; right: -12px; bottom: -10px; display: grid; place-items: center; width: 36px; height: 36px; border-radius: 11px; background: var(--ink); color: #fff; box-shadow: 0 0 0 4px var(--paper); }
    .face b svg { width: 18px; }
    .eyebrow { margin: 0 0 10px; font-size: 12px; font-weight: 600; letter-spacing: .14em; text-transform: uppercase; color: var(--ink3); }
    h1 { margin: 0; font: 400 clamp(42px, 8vw, 64px)/1 'Instrument Serif', Georgia, serif; letter-spacing: -.02em; text-wrap: balance; }
    h1 em { font-style: italic; }
    .sub { margin: 16px auto 0; max-width: 400px; color: var(--ink2); font-size: 16.5px; text-wrap: pretty; }
    .actions { display: flex; flex-direction: column; align-items: center; gap: 12px; margin-top: 32px; }
    .btn { display: inline-flex; align-items: center; justify-content: center; gap: 10px; height: 54px; padding: 0 26px; border-radius: 999px; font-size: 15.5px; font-weight: 550; text-decoration: none; white-space: nowrap; transition: transform .15s var(--ease), background-color .15s, box-shadow .2s; }
    .btn svg { width: 18px; height: 18px; flex: none; }
    .btn.ink { background: var(--ink); color: #fff; box-shadow: 0 10px 24px rgba(17,17,15,.18); }
    .btn.ink:hover { background: #2c2c2a; }
    .btn.ghost { height: 46px; background: #fff; color: var(--ink); box-shadow: inset 0 0 0 1px var(--line), 0 1px 2px rgba(17,17,15,.04); font-size: 14.5px; }
    .btn.ghost:hover { background: #fbfaf8; }
    .btn:active { transform: scale(.98); }
    .note { margin: 4px 0 0; font-size: 13.5px; color: var(--ink3); }
    .note a { color: var(--ink2); text-underline-offset: 3px; }
    .others { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; margin-top: 36px; padding-top: 24px; border-top: 1px solid var(--line); }
    .others > span:first-child { width: 100%; font-size: 12px; color: var(--ink3); margin-bottom: 4px; }
    .chip { display: inline-flex; align-items: center; gap: 7px; height: 34px; padding: 0 14px; border-radius: 999px; background: #fff; box-shadow: inset 0 0 0 1px var(--line); font-size: 13px; color: var(--ink2); text-decoration: none; }
    .chip svg { width: 14px; height: 14px; }
    .chip.soon { background: transparent; }
    .code { display: inline-flex; align-items: center; gap: 8px; margin-top: 18px; font-size: 13px; color: var(--ink3); }
    .code code { padding: 4px 9px; border-radius: 7px; background: #fff; box-shadow: inset 0 0 0 1px var(--line); font: 500 13px/1.2 ui-monospace, 'Geist Mono', monospace; letter-spacing: .05em; color: var(--ink); user-select: all; }
    .dead .sub { max-width: 340px; }
    @media (prefers-reduced-motion: reduce) { .card { animation: none; } }
  </style>
</head>
<body>
  <header class="top"><a class="brand" href="/"><i>${TENT}</i>Tentey</a><a class="site" href="/">What is Tentey?</a></header>
  <main>
    ${
      ok
        ? `<div class="card">
      <div class="face">${photo ? `<img src="${esc(photo)}" alt="" />` : esc(initials(team?.name ?? 'Tentey'))}<b>${TENT}</b></div>
      <p class="eyebrow">You’re invited</p>
      <h1>${team ? `Join <em>${esc(team.name)}</em>` : 'Join the team <em>on Tentey</em>'}</h1>
      <p class="sub">${esc(people)}Team chat, meeting notes, tasks and agents in every thread.</p>

      <div class="actions" id="actions">
        <!-- Filled in for this device by the script below; without it, every option shows. -->
        <a class="btn ink" data-for="windows" href="${esc(windows?.href ?? BETA)}"${windows ? ' download' : ''}>${WINDOWS}${esc(windows?.label ?? 'Get Tentey for Windows')}</a>
        <a class="btn ink" data-for="iphone" href="${esc(iphone.href)}">${APPLE}${esc(iphone.label)}</a>
        <a class="btn ghost" data-open href="${open}">Already have Tentey? Open the invite${ARROW}</a>
        <p class="note" data-for="mac" hidden>The Mac app is on its way. Get Tentey on your iPhone for now, then open this link there.</p>
        <p class="note" data-for="windows" hidden>After it installs, come back and open the invite.</p>
      </div>

      <div class="others" id="others">
        <span>Also on</span>
        <a class="chip" data-chip="iphone" href="${esc(iphone.href)}">${APPLE}iPhone</a>
        ${windows ? `<a class="chip" data-chip="windows" href="${esc(windows.href)}" download>${WINDOWS}Windows</a>` : ''}
        <span class="chip soon" data-chip="mac">${APPLE}Mac · coming soon</span>
      </div>
      <div class="code">Or join with code <code>${esc(code)}</code></div>
    </div>`
        : `<div class="card dead">
      <div class="face">${esc('T')}<b>${TENT}</b></div>
      <h1>This invite <em>has expired</em></h1>
      <p class="sub">The link was reset or is no longer valid. Ask whoever sent it for a new one.</p>
      <div class="actions"><a class="btn ghost" href="/">What is Tentey?${ARROW}</a></div>
    </div>`
    }
  </main>
  <script>
    // Show the download for this device first. iPhone: the App Store (or the beta). Windows: the
    // installer. Mac: the Mac app isn't out yet, so point at the iPhone. Everything else: both.
    (function () {
      var actions = document.getElementById('actions');
      if (!actions) return;
      var ua = navigator.userAgent;
      var ipad = /iPad/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
      var device = /iPhone|iPod/.test(ua) || ipad ? 'iphone' : /Windows/.test(ua) ? 'windows' : /Macintosh|Mac OS X/.test(ua) ? 'mac' : /Android/.test(ua) ? 'android' : 'other';
      var windowsLive = ${windows ? 'true' : 'false'};
      var primary = device === 'windows' && windowsLive ? 'windows' : device === 'iphone' || device === 'mac' ? 'iphone' : null;
      actions.querySelectorAll('.btn.ink[data-for]').forEach(function (b) {
        b.hidden = primary ? b.getAttribute('data-for') !== primary : b.getAttribute('data-for') === 'windows' && !windowsLive;
      });
      actions.querySelectorAll('.note[data-for]').forEach(function (n) {
        n.hidden = n.getAttribute('data-for') !== device || (device === 'windows' && !windowsLive);
      });
      // The chip for the device already offered above isn't repeated below.
      document.querySelectorAll('[data-chip]').forEach(function (c) {
        if (c.getAttribute('data-chip') === primary) c.hidden = true;
      });
    })();
  </script>
</body>
</html>`;
}
