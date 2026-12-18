/**
 * Calls to Tentey's AI server (server/ in the repo), the same endpoints the phone uses. They go
 * from here rather than the page: the server turns away web pages from other sites, and the
 * app's own requests carry no page origin. Every call carries the person's Supabase token.
 */

const BASE = (import.meta.env.VITE_API_URL ?? '').replace(/\/+$/, '');

export const aiConfigured = () => /^https:\/\//.test(BASE);

export class AiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

async function failed(res: Response, what: string): Promise<never> {
  const why = (await res.json().catch(() => null)) as { code?: string } | null;
  throw new AiError(res.status, `${what} returned ${res.status}`, why?.code);
}

/** A few minutes of audio to text, with who spoke when. */
export async function transcribe(audio: ArrayBuffer, mime: string, token: string): Promise<{ text: string; turns: { speaker: number; text: string }[] }> {
  if (!aiConfigured()) throw new AiError(0, 'This build has no AI server');
  if (!audio.byteLength) return { text: '', turns: [] };
  let res: Response;
  // Sent as a file with its real name: sent bare, the server would name a webm recording "turn.wav".
  const type = mime.split(';')[0] || 'audio/webm';
  const form = new FormData();
  form.set('mode', 'meeting');
  form.set('file', new Blob([Buffer.from(audio)], { type }), `meeting.${type.split('/')[1] || 'webm'}`);
  try {
    res = await fetch(`${BASE}/api/transcribe`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'X-Mode': 'meeting' },
      body: form,
      signal: AbortSignal.timeout(90_000),
    });
  } catch {
    throw new AiError(0, 'Could not reach the server');
  }
  if (!res.ok) await failed(res, 'Transcribe');
  const body = (await res.json().catch(() => null)) as { text?: unknown; turns?: unknown } | null;
  if (!body || typeof body.text !== 'string') throw new AiError(502, 'Transcribe sent back something unreadable');
  const turns = Array.isArray(body.turns)
    ? body.turns
        .filter((t): t is { speaker: number; text: string } => !!t && typeof (t as { text?: unknown }).text === 'string' && typeof (t as { speaker?: unknown }).speaker === 'number')
        .map((t) => ({ speaker: Math.round(t.speaker), text: t.text.trim() }))
        .filter((t) => t.text)
    : [];
  return { text: body.text.trim(), turns };
}

/** Chats: call an agent into a chat (`/api/agent`) or tell the others' phones (`/api/notify`). */
export async function chatCall(path: 'agent' | 'notify', body: unknown, token: string): Promise<unknown> {
  if (!aiConfigured()) throw new AiError(0, 'This build has no AI server');
  let res: Response;
  try {
    res = await fetch(`${BASE}/api/${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(path === 'agent' ? 305_000 : 30_000),
    });
  } catch {
    throw new AiError(0, 'Could not reach the server');
  }
  if (!res.ok) await failed(res, path === 'agent' ? 'Agent' : 'Notify');
  return res.json().catch(() => null);
}

export type NotesProgress = { title: string; summary: string };

/** Each Server-Sent Event's JSON, in order, until the stream ends. */
async function* sse(res: Response): AsyncGenerator<Record<string, unknown>> {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    buffer += decoder.decode(value, { stream: true });
    let cut: number;
    while ((cut = buffer.indexOf('\n\n')) >= 0) {
      const chunk = buffer.slice(0, cut);
      buffer = buffer.slice(cut + 2);
      const line = chunk.split('\n').find((l) => l.startsWith('data:'));
      if (!line) continue;
      try {
        yield JSON.parse(line.slice(5).trim()) as Record<string, unknown>;
      } catch {
        // a broken line: skip it
      }
    }
  }
}

/**
 * The transcript to written notes. Streamed: `onProgress` sees the title and summary as they're
 * written, and the server's keep-alives mean a long write-up never looks like a dead connection.
 * A server without streaming answers with plain JSON, which works the same.
 */
export async function writeNotes(body: unknown, token: string, onProgress?: (p: NotesProgress) => void): Promise<unknown> {
  if (!aiConfigured()) throw new AiError(0, 'This build has no AI server');
  let res: Response;
  try {
    res = await fetch(`${BASE}/api/notes`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(305_000),
    });
  } catch {
    throw new AiError(0, 'Could not reach the server');
  }
  if (!res.ok) await failed(res, 'Notes');
  if (!(res.headers.get('content-type') ?? '').includes('text/event-stream') || !res.body) return res.json().catch(() => null);
  try {
    for await (const ev of sse(res)) {
      if (ev.type === 'progress') onProgress?.({ title: String(ev.title ?? ''), summary: String(ev.summary ?? '') });
      else if (ev.type === 'reset') onProgress?.({ title: '', summary: '' });
      else if (ev.type === 'done') return ev.note;
      else if (ev.type === 'error') throw new AiError(typeof ev.status === 'number' ? ev.status : 502, String(ev.error ?? 'Notes failed'), typeof ev.code === 'string' ? ev.code : undefined);
    }
  } catch (e) {
    if (e instanceof AiError) throw e;
    throw new AiError(0, 'The connection dropped while writing your notes');
  }
  throw new AiError(502, 'The notes stopped part way');
}

/**
 * A question for Ask, streamed: `onText` hears the answer so far as it's written (the server's
 * Server-Sent Events), and the result is the final answer with the ids of the notes it used.
 */
export async function ask(body: unknown, token: string, onText: (soFar: string) => void): Promise<{ answer: string; cites: string[] }> {
  if (!aiConfigured()) throw new AiError(0, 'This build has no AI server');
  let res: Response;
  try {
    res = await fetch(`${BASE}/api/ask`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(125_000),
    });
  } catch {
    throw new AiError(0, 'Could not reach the server');
  }
  if (!res.ok) await failed(res, 'Ask');
  const type = res.headers.get('content-type') ?? '';
  if (!type.includes('text/event-stream') || !res.body) {
    const raw = (await res.json().catch(() => null)) as { answer?: string; cites?: string[]; ask?: { answer?: string; cites?: string[] } } | null;
    const out = raw?.ask ?? raw;
    if (!out || typeof out.answer !== 'string') throw new AiError(502, 'The answer came back in the wrong shape');
    return { answer: out.answer, cites: Array.isArray(out.cites) ? out.cites : [] };
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let soFar = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let cut: number;
    while ((cut = buffer.indexOf('\n\n')) >= 0) {
      const chunk = buffer.slice(0, cut);
      buffer = buffer.slice(cut + 2);
      const line = chunk.split('\n').find((l) => l.startsWith('data:'));
      if (!line) continue;
      let ev: { type?: string; text?: string; answer?: string; cites?: string[]; code?: string; error?: string };
      try {
        ev = JSON.parse(line.slice(5).trim());
      } catch {
        continue;
      }
      if (ev.type === 'delta' && ev.text) onText((soFar += ev.text));
      else if (ev.type === 'reset') onText((soFar = ''));
      else if (ev.type === 'done') return { answer: ev.answer ?? soFar, cites: Array.isArray(ev.cites) ? ev.cites : [] };
      else if (ev.type === 'error') throw new AiError(502, ev.error ?? 'Ask failed', ev.code);
    }
  }
  if (soFar) return { answer: soFar, cites: [] };
  throw new AiError(502, 'The answer stopped part way');
}
