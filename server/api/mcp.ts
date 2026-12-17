/**
 * POST /api/mcp: Tentey as an MCP server (Streamable HTTP, stateless JSON), so Claude can read your
 * notes. Add it in Claude as a custom connector with the URL the app shows:
 *   https://<server>/api/mcp?key=tentey_...
 * (an `Authorization: Bearer tentey_...` header works too). The key belongs to one account, is
 * stored only as a hash, and can be replaced or revoked from the app. Read-only: nothing here
 * changes a note.
 *
 * Server env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
 */

import { dbReady, noteById, recentNotes, userByMcpKey, type CloudNote } from '../lib/db.js';
import { corsHeaders, json, overLimit } from '../lib/http.js';

export const config = { maxDuration: 30 };

const VERSION = '2025-06-18';
const SUPPORTED = new Set(['2025-06-18', '2025-03-26', '2024-11-05']);

type Rpc = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };

const TOOLS = [
  {
    name: 'search_notes',
    title: 'Search notes',
    description:
      "Search the user's Tentey notes (meetings, calls, classes and notes they wrote) by words, names, companies or numbers. Returns matching notes, newest first, with id, date, title and summary.",
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Words to look for, e.g. "Priya budget" or "Series A"' },
        limit: { type: 'number', description: 'Most notes to return (default 10, max 25)' },
      },
      required: ['query'],
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'get_note',
    title: 'Read a note',
    description: 'The full note: summary, every section and bullet, action items with due dates, people and folder.',
    inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'Note id from search_notes or list_recent_notes' } }, required: ['id'] },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'list_recent_notes',
    title: 'Recent notes',
    description: "The user's most recent notes, newest first, with id, date, title and summary.",
    inputSchema: { type: 'object', properties: { days: { type: 'number', description: 'How many days back (default 7, max 60)' } } },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'list_action_items',
    title: 'Open action items',
    description: 'Every to-do from the last 30 days of notes that is not done yet, with its due date and the note it came from.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
  },
] as const;

const plain = (s: string) => s.replace(/\*\*/g, '');
const day = (t: number) => new Date(t).toISOString().slice(0, 10);
const line = (n: CloudNote) => `- ${n.title || 'Untitled'} (${day(n.startedAt)}, id ${n.id})${n.summary ? `\n  ${plain(n.summary)}` : ''}`;

function full(n: CloudNote): string {
  const out = [`# ${n.title || 'Untitled'}`, `Date: ${new Date(n.startedAt).toISOString()}`];
  if (n.folder) out.push(`Folder: ${n.folder}`);
  if (n.people?.length) out.push(`People: ${n.people.join(', ')}`);
  if (n.summary) out.push('', plain(n.summary));
  for (const b of n.blocks ?? []) {
    const t = plain(b.text ?? '').trim();
    if (!t) continue;
    if (b.type === 'h') out.push('', `## ${t}`);
    else if (b.type === 'todo') out.push(`- [${b.done ? 'x' : ' '}] ${t}${b.due ? ` (due ${b.due})` : ''}`);
    else if (b.type === 'li') out.push(`- ${t}`);
    else out.push(t);
  }
  return out.join('\n');
}

const haystack = (n: CloudNote) => plain([n.title, n.summary, n.folder ?? '', ...(n.people ?? []), ...(n.blocks ?? []).map((b) => b.text)].join(' ')).toLowerCase();

async function callTool(user: string, name: string, args: Record<string, unknown>): Promise<string> {
  if (name === 'search_notes') {
    const words = String(args.query ?? '')
      .toLowerCase()
      .split(/\s+/)
      .filter((w) => w.length > 1);
    const limit = Math.min(25, Math.max(1, Number(args.limit) || 10));
    const notes = await recentNotes(user, 400);
    const hits = notes
      .map((n) => ({ n, score: words.reduce((s, w) => s + (haystack(n).includes(w) ? 1 : 0), 0) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score || b.n.startedAt - a.n.startedAt)
      .slice(0, limit);
    return hits.length ? hits.map((x) => line(x.n)).join('\n') : 'No notes match that.';
  }
  if (name === 'get_note') {
    const n = await noteById(user, String(args.id ?? ''));
    return n ? full(n) : 'No note with that id.';
  }
  if (name === 'list_recent_notes') {
    const days = Math.min(60, Math.max(1, Number(args.days) || 7));
    const since = Date.now() - days * 86_400_000;
    const notes = (await recentNotes(user, 200)).filter((n) => n.startedAt >= since);
    return notes.length ? notes.map(line).join('\n') : `No notes in the last ${days} days.`;
  }
  if (name === 'list_action_items') {
    const since = Date.now() - 30 * 86_400_000;
    const items = (await recentNotes(user, 200))
      .filter((n) => n.startedAt >= since)
      .flatMap((n) => (n.blocks ?? []).filter((b) => b.type === 'todo' && !b.done && b.text?.trim()).map((b) => ({ n, b })))
      .sort((a, b) => (a.b.due ?? '9999').localeCompare(b.b.due ?? '9999'));
    return items.length ? items.map(({ n, b }) => `- ${plain(b.text)}${b.due ? ` (due ${b.due})` : ''} — from "${n.title}" (${day(n.startedAt)}, id ${n.id})`).join('\n') : 'No open action items.';
  }
  throw new Error(`Unknown tool: ${name}`);
}

async function answer(user: string, msg: Rpc): Promise<object | null> {
  const id = msg.id ?? null;
  const ok = (result: unknown) => ({ jsonrpc: '2.0', id, result });
  const fail = (code: number, message: string) => ({ jsonrpc: '2.0', id, error: { code, message } });
  // Notifications (no id) get no answer.
  if (msg.id === undefined) return null;
  switch (msg.method) {
    case 'initialize': {
      const asked = String(msg.params?.protocolVersion ?? '');
      return ok({
        protocolVersion: SUPPORTED.has(asked) ? asked : VERSION,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'tentey', title: 'Tentey', version: '1.0.0' },
        instructions: "Tentey is the user's AI note taker. Use these tools to look up what was said and decided in their meetings, calls and classes, and their open action items. Cite the note title and date.",
      });
    }
    case 'ping':
      return ok({});
    case 'tools/list':
      return ok({ tools: TOOLS });
    case 'tools/call': {
      const name = String(msg.params?.name ?? '');
      const args = (msg.params?.arguments ?? {}) as Record<string, unknown>;
      try {
        const text = await callTool(user, name, args);
        return ok({ content: [{ type: 'text', text }], isError: false });
      } catch (e) {
        if (e instanceof Error && e.message.startsWith('Unknown tool')) return fail(-32602, e.message);
        return ok({ content: [{ type: 'text', text: "Couldn't read your notes just now. Try again." }], isError: true });
      }
    }
    default:
      return fail(-32601, `Method not found: ${msg.method}`);
  }
}

async function handle(request: Request): Promise<Response> {
  const headers = { ...corsHeaders(request), 'Access-Control-Allow-Headers': 'Content-Type, Authorization, Accept, Mcp-Session-Id, Mcp-Protocol-Version' };
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  // Stateless: no server-to-client stream to open.
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { ...headers, Allow: 'POST, OPTIONS' } });
  if (!dbReady()) return json(request, 503, { error: 'Notes storage is not configured' });

  const url = new URL(request.url);
  const bearer = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '').trim();
  const key = bearer || url.searchParams.get('key') || '';
  if (!/^tentey_[a-f0-9]{48}$/.test(key)) return json(request, 401, { error: 'Missing or invalid Tentey connector key' }, { 'WWW-Authenticate': 'Bearer' });
  let user: string | null;
  try {
    user = await userByMcpKey(key);
  } catch {
    return json(request, 503, { error: 'Try again' });
  }
  if (!user) return json(request, 401, { error: 'That connector key was replaced or revoked. Make a new one in Tentey › Settings.' });
  if (overLimit(`mcp:${user}`, 60)) return json(request, 429, { error: 'Slow down' }, { 'Retry-After': '60' });

  // A connector sends one call or a small batch: cap both so one request can't fan out into thousands of reads.
  if (Number(request.headers.get('content-length') ?? 0) > 64_000) return json(request, 413, { error: 'Request too large' });
  let body: unknown;
  try {
    const text = await request.text();
    if (text.length > 64_000) return json(request, 413, { error: 'Request too large' });
    body = JSON.parse(text);
  } catch {
    return json(request, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
  }
  const batch = Array.isArray(body);
  const messages: unknown[] = batch ? (body as unknown[]) : [body];
  if (messages.length > 10) return json(request, 400, { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Send at most 10 calls at once' } });
  const replies = (await Promise.all(messages.map((m) => answer(user, (m ?? {}) as Rpc)))).filter((r): r is object => r !== null);
  if (!replies.length) return new Response(null, { status: 202, headers });
  return json(request, 200, batch ? replies : replies[0]);
}

export default { fetch: handle };
