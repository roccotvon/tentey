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
  try {
    res = await fetch(`${BASE}/api/transcribe`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': mime.split(';')[0] || 'audio/webm', 'X-Mode': 'meeting' },
      body: Buffer.from(audio),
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

/** The transcript to written notes. */
export async function writeNotes(body: unknown, token: string): Promise<unknown> {
  if (!aiConfigured()) throw new AiError(0, 'This build has no AI server');
  let res: Response;
  try {
    res = await fetch(`${BASE}/api/notes`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(305_000),
    });
  } catch {
    throw new AiError(0, 'Could not reach the server');
  }
  if (!res.ok) await failed(res, 'Notes');
  return res.json().catch(() => null);
}
