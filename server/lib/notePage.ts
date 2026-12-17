/**
 * The page behind tentey.com/n/<code>, a note someone shared as a link. tentey.com rewrites that path
 * here (site/vercel.json). The page names the note and who shared it, and nothing more: reading it
 * takes the Tentey app. With the app installed, iOS opens the app instead of this page.
 */

import type { NoteLinkPreview } from './db.js';
import { esc, GET_TENTEY } from './invitePage.js';

const validCode = (code: string) => /^[A-Za-z0-9]{12,32}$/.test(code);

export function notePage(rawCode: string, link: NoteLinkPreview | null): string {
  const ok = validCode(rawCode) && Boolean(link);
  const code = ok ? rawCode : '';
  const name = link?.title.trim() || 'A meeting note';
  const from = link?.from.trim() || '';
  const title = ok ? `${name} on Tentey` : 'A note on Tentey';
  const description = ok
    ? `${from ? `${from} shared a note with you.` : 'A note was shared with you.'} Open it in Tentey to read it and keep your own copy.`
    : 'This link was turned off. Ask whoever sent it to share it again.';
  const heading = ok ? `<em>${esc(name)}</em>` : `This note<br /><em>isn't shared anymore.</em>`;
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
  <meta property="og:url" content="https://tentey.com/n/${esc(code)}" />
  <meta property="og:image" content="https://tentey.com/icon.png" />
  <meta name="twitter:card" content="summary" />
  <meta name="twitter:title" content="${esc(title)}" />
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
      <div class="tile-mark"><img src="/mark.svg" alt="" /></div>
      ${ok && from ? `<p class="fine" style="margin:0">${esc(from)} shared a note</p>` : ''}
      <h1>${heading}</h1>
      <p class="sub">${esc(ok ? 'Notes open in the Tentey app. Read it there and keep your own copy.' : 'Ask whoever sent it to share it again.')}</p>
      <div class="cta">
        ${ok ? `<a class="pill pill-ink pill-lg" href="tentey://n/${esc(code)}">Open in Tentey</a>` : ''}
        <a class="fine" href="${GET_TENTEY}" style="text-decoration:underline;text-underline-offset:3px">Don't have it yet? Get Tentey</a>
      </div>
    </div>
  </main>
</body>
</html>`;
}
