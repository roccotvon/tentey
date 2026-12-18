import { createServer, type Server } from 'node:http';

/**
 * Where Google, Microsoft and GitHub sign-in comes back to. The sign-in itself happens in your
 * browser; when it finishes, Supabase sends the browser to this tiny page on your own computer,
 * which hands the one-time code to the app and tells you to go back. Only this app holds the PKCE
 * secret that turns that code into a session, so the code is useless to anything else.
 *
 * Supabase must allow this address: Authentication → URL Configuration → Redirect URLs.
 */
export const AUTH_PORT = 47824;
export const AUTH_REDIRECT = `http://127.0.0.1:${AUTH_PORT}/auth/callback`;

let server: Server | null = null;

const page = (title: string, body: string) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>
<style>html,body{height:100%;margin:0}body{display:grid;place-items:center;background:#fff;color:#111110;
font:15px/1.5 'Segoe UI Variable Text',system-ui,-apple-system,sans-serif}main{text-align:center;max-width:380px;padding:24px}
.tile{width:56px;height:56px;border-radius:17px;background:#111110;display:grid;place-items:center;margin:0 auto 22px}
h1{font:400 36px/1.1 Georgia,serif;margin:0 0 8px}p{margin:0;color:#62625d}</style></head>
<body><main><div class="tile"><svg width="31" height="25" viewBox="-3 -3 106 86"><path fill="#fff" stroke="#fff" stroke-width="3.5" stroke-linejoin="round" d="M47.6 1.7C48.8 0.3 51.2 0.3 52.4 1.7Q77 30 99.6 60.7C100.3 61.7 99.9 63 98.8 63.4L64.6 79.3C63.8 79.7 62.9 79.3 62.7 78.4L50 26L37.3 78.4C37.1 79.3 36.2 79.7 35.4 79.3L1.2 63.4C0.1 63 -0.3 61.7 0.4 60.7Q23 30 47.6 1.7Z"/></svg></div>
<h1>${title}</h1><p>${body}</p></main></body></html>`;

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Starts the page (once) and returns its address; every result goes to `onResult`. */
export function listenForAuth(onResult: (r: { code?: string; error?: string }) => void): Promise<string> {
  if (server?.listening) return Promise.resolve(AUTH_REDIRECT);
  return new Promise((resolve, reject) => {
    server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', AUTH_REDIRECT);
      if (url.pathname !== '/auth/callback') {
        res.writeHead(404).end();
        return;
      }
      const code = url.searchParams.get('code') ?? undefined;
      const error = url.searchParams.get('error_description') ?? url.searchParams.get('error') ?? undefined;
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(
        code
          ? page('Back to Tentey', 'Tentey is finishing signing you in. You can close this tab.')
          : page('That didn’t work', `${error ? `${escape(error)}. ` : ''}Go back to Tentey and try again.`),
      );
      onResult(code ? { code } : { error: error || 'Sign-in was cancelled.' });
    });
    server.once('error', reject);
    server.listen(AUTH_PORT, '127.0.0.1', () => resolve(AUTH_REDIRECT));
  });
}
