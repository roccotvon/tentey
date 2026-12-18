/**
 * The page behind tentey.com/join/<code>. tentey.com rewrites that path here (site/vercel.json) so the
 * link preview in Messages, WhatsApp or Slack can name the team and show its card. With the app
 * installed, iOS opens the app instead of this page.
 */

import type { InviteTeam } from './db.js';

/** Where "get the app" links go. The beta until the App Store listing is live. */
export const GET_TENTEY = 'mailto:roccos@provarion.ai?subject=Tentey%20beta';
/** Where an invite sends someone who doesn't have Tentey yet: the site's Get Tentey section. */
export const GET_PAGE = 'https://tentey.com/#get';

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

/** Invite codes are letters and digits; anything else never goes into a link on this page. */
const validCode = (code: string) => /^[A-Za-z0-9]{6,32}$/.test(code);

export function invitePage(rawCode: string, team: InviteTeam | null, api: string): string {
  const ok = validCode(rawCode);
  const code = ok ? rawCode : '';
  if (!ok) team = null;
  const title = team ? `Join ${team.name} on Tentey` : 'Join a team on Tentey';
  const people = team && team.members > 0 ? `${team.members} ${team.members === 1 ? 'person' : 'people'}` : '';
  const description = team
    ? `${people ? `${people} share` : 'Share'} meeting notes, talk them through and call agents into the chat.`
    : 'Meeting notes, a team chat and agents, on your iPhone.';
  const image = `${api}/api/invite-card?code=${encodeURIComponent(code)}`;
  const heading = team ? `Join <em>${esc(team.name)}</em>` : `You're invited<br /><em>to a team.</em>`;
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(description)}" />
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
  <meta name="twitter:image" content="${esc(image)}" />
  <meta name="robots" content="noindex" />
  <link rel="icon" type="image/svg+xml" href="/favicon.svg?v=4" />
  <link rel="apple-touch-icon" href="/apple-touch-icon.png?v=4" />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600&family=Instrument+Serif:ital@0;1&display=swap" rel="stylesheet" />
  <link rel="stylesheet" href="/style.css?v=21" />
</head>
<body>
  <header class="nav scrolled"><a class="brand" href="/"><img src="/mark.svg" alt="" />Tentey</a></header>
  <main class="join">
    <div class="card-join">
      <div class="tile-mark">${team?.photo ? `<img src="${esc(team.photo)}" alt="" style="width:100%;height:100%;object-fit:cover;border-radius:inherit" />` : '<img src="/mark.svg" alt="" />'}</div>
      <h1>${heading}</h1>
      <p class="sub">${esc(team ? `${people ? `${people} on Tentey. ` : ''}Share meeting notes, talk them through, and call agents into the chat.` : 'This invite link was reset or is no longer valid. Ask for a new one.')}</p>
      <div class="cta" id="try">
        ${ok ? `<a class="pill pill-ink pill-lg" id="open" href="tentey://join/${esc(code)}">Open in Tentey</a>` : ''}
        <a class="fine" href="${GET_PAGE}" style="text-decoration:underline;text-underline-offset:3px">Don't have Tentey yet? Get it first</a>
      </div>
      ${
        ok
          ? `<div class="get-first" id="get" hidden>
        <b>Get Tentey first</b>
        <p>Tentey isn't on this <span data-device>device</span> yet. Get it, then open this link again${team ? ` to join ${esc(team.name)}` : ''}. Or, once it's installed, join with this code:</p>
        <code>${esc(code)}</code>
        <div class="cta">
          <a class="pill pill-ink pill-lg" href="${GET_PAGE}">Get Tentey</a>
          <a class="fine" href="tentey://join/${esc(code)}" style="text-decoration:underline;text-underline-offset:3px">I have it. Open the invite</a>
        </div>
      </div>`
          : ''
      }
    </div>
  </main>
  <style>
    [hidden] { display: none !important; }
    .get-first { margin-top: 24px; padding: 20px; border-radius: 18px; background: #f5f5f3; box-shadow: inset 0 0 0 1px rgba(17,17,15,.08); text-align: left; }
    .get-first b { display: block; font-size: 15px; margin-bottom: 6px; }
    .get-first p { margin: 0 0 12px; color: #62625d; font-size: 14px; line-height: 1.5; }
    .get-first code { display: inline-block; margin-bottom: 16px; padding: 6px 10px; border-radius: 8px; background: #fff; box-shadow: inset 0 0 0 1px rgba(17,17,15,.08); font: 500 14px/1.2 ui-monospace, monospace; letter-spacing: .04em; user-select: all; }
    .get-first .cta { justify-content: flex-start; margin-top: 0; }
  </style>
  <script>
    // With Tentey installed, an iPhone opens the app from this link and never shows the page, so
    // a phone that shows it doesn't have Tentey: say so first. A computer tries the app when you
    // tap Open; if nothing takes over within a moment, Tentey isn't installed there yet.
    (function () {
      var get = document.getElementById('get');
      var open = document.getElementById('open');
      if (!get || !open) return;
      var ua = navigator.userAgent;
      var phone = /iPhone|iPad|iPod|Android/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
      var device = /iPhone|iPod/.test(ua) ? 'iPhone' : /iPad/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) ? 'iPad' : /Android/.test(ua) ? 'phone' : /Mac/.test(ua) ? 'Mac' : /Win/.test(ua) ? 'computer' : 'device';
      var d = get.querySelector('[data-device]');
      if (d) d.textContent = device;
      var showGet = function () { get.hidden = false; document.getElementById('try').hidden = true; };
      if (phone) return showGet();
      open.addEventListener('click', function () {
        var left = false;
        var away = function () { left = true; };
        window.addEventListener('blur', away, { once: true });
        document.addEventListener('visibilitychange', away, { once: true });
        setTimeout(function () { if (!left && !document.hidden) showGet(); }, 1600);
      });
    })();
  </script>
</body>
</html>`;
}
