/**
 * Grok (xAI) for text: the same structured calls brain.ts makes, over xAI's Responses API
 * (POST /v1/responses) with a JSON Schema answer format built from the Zod schema. The answer is
 * validated again with Zod, so a malformed reply never reaches a caller.
 *
 * Speed comes first. Everyday work (Ask, notes, emails, agents) runs on the fast model; only a
 * call that asks for high effort gets the big one. Every call streams from xAI, so a request that
 * goes quiet is dropped after a few seconds instead of waiting out its whole limit, and is tried
 * once more on the fast model with no long think while there is still time.
 *
 * Server env:
 *   XAI_API_KEY       required (the same key as transcription)
 *   XAI_FAST_MODEL    default grok-4.3 (everyday work)
 *   XAI_TEXT_MODEL    default grok-4.7 (high-effort work only)
 */

import { z } from 'zod';

import { env } from './http.js';

const BASE = 'https://api.x.ai/v1';

export type GrokEffort = 'none' | 'low' | 'medium' | 'high' | 'xhigh';
export type GrokMessage = { role: 'system' | 'user' | 'assistant'; content: string };
/** Which model answers, and how long it may think first. */
export type GrokPlan = { model: string; effort: GrokEffort };

export class GrokError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export const fastModel = () => env('XAI_FAST_MODEL') ?? 'grok-4.3';
export const deepModel = () => env('XAI_TEXT_MODEL') ?? 'grok-4.7';
export const grokReady = () => Boolean(env('XAI_API_KEY'));

/** Once the answer has started, a gap this long means the request is stuck. */
const STALL_MS = 20_000;
/** A retry needs at least this long to be worth starting. */
const RETRY_MIN_MS = 15_000;

/** How long a call may go before its first word: a short think is quick, a deep one may take its whole limit. */
function firstWordMs(plan: GrokPlan, timeoutMs: number): number {
  if (plan.effort === 'none') return Math.min(timeoutMs, 25_000);
  if (plan.effort === 'low' || plan.effort === 'medium') return Math.min(timeoutMs, 60_000);
  return timeoutMs;
}

/** The Zod schema as plain JSON Schema (no $schema header, which the API doesn't need). */
function jsonSchema(schema: z.ZodType): Record<string, unknown> {
  const { $schema: _drop, ...rest } = z.toJSONSchema(schema, { target: 'draft-2020-12' }) as Record<string, unknown>;
  return rest;
}

function body(messages: GrokMessage[], schema: z.ZodType, plan: GrokPlan, maxTokens: number) {
  return JSON.stringify({
    model: plan.model,
    input: messages,
    reasoning: { effort: plan.effort },
    max_output_tokens: maxTokens,
    text: { format: { type: 'json_schema', name: 'answer', schema: jsonSchema(schema) } },
    store: false,
    stream: true,
  });
}

type Output = { type?: string; content?: { type?: string; text?: string; refusal?: string }[] }[];

/** The answer text from a finished response (the message item's output_text parts). */
function outputText(response: { output?: Output; output_text?: string; status?: string; incomplete_details?: { reason?: string } | null }): string {
  if (response.status === 'incomplete') throw new GrokError(502, `Answer was cut off (${response.incomplete_details?.reason ?? 'incomplete'})`);
  if (typeof response.output_text === 'string' && response.output_text) return response.output_text;
  const parts = (response.output ?? []).filter((o) => o.type === 'message').flatMap((o) => o.content ?? []);
  const refusal = parts.find((p) => p.type === 'refusal' && p.refusal);
  if (refusal) throw new GrokError(422, refusal.refusal ?? 'refused');
  return parts
    .filter((p) => p.type === 'output_text')
    .map((p) => p.text ?? '')
    .join('');
}

function parse<S extends z.ZodType>(schema: S, text: string): z.infer<S> {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new GrokError(502, 'Output was not JSON');
  }
  const r = schema.safeParse(data);
  if (!r.success) throw new GrokError(502, `Output failed the schema: ${r.error.issues[0]?.message ?? ''}`);
  return r.data as z.infer<S>;
}

/** One streamed attempt. A request that goes quiet, or runs past `timeoutMs`, ends as a 504. */
async function attempt<S extends z.ZodType>(
  schema: S,
  messages: GrokMessage[],
  plan: GrokPlan,
  maxTokens: number,
  timeoutMs: number,
  onText?: (soFar: string) => void,
): Promise<z.infer<S>> {
  const stop = new AbortController();
  let why = '';
  const end = (reason: string) => () => {
    why = reason;
    stop.abort();
  };
  const total = setTimeout(end('took too long'), timeoutMs);
  let quiet = setTimeout(end('never started answering'), firstWordMs(plan, timeoutMs));
  const heard = () => {
    clearTimeout(quiet);
    quiet = setTimeout(end('went quiet mid-answer'), STALL_MS);
  };
  try {
    const res = await fetch(`${BASE}/responses`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env('XAI_API_KEY') ?? ''}`, 'Content-Type': 'application/json' },
      body: body(messages, schema, plan, maxTokens),
      signal: stop.signal,
    });
    if (!res.ok) throw new GrokError(res.status, (await res.text().catch(() => '')).slice(0, 400));
    if (!res.body) throw new GrokError(502, 'No response stream');
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    let text = '';
    let final = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      let cut: number;
      while ((cut = buffer.indexOf('\n\n')) >= 0) {
        const frame = buffer.slice(0, cut);
        buffer = buffer.slice(cut + 2);
        const data = frame
          .split('\n')
          .filter((l) => l.startsWith('data:'))
          .map((l) => l.slice(5).trim())
          .join('');
        if (!data || data === '[DONE]') continue;
        let event: { type?: string; delta?: string; response?: Parameters<typeof outputText>[0]; error?: { message?: string } };
        try {
          event = JSON.parse(data);
        } catch {
          continue;
        }
        if (event.type === 'response.output_text.delta' && typeof event.delta === 'string') {
          heard();
          text += event.delta;
          onText?.(text);
        } else if (event.type === 'response.completed' && event.response) {
          final = outputText(event.response);
        } else if (event.type === 'response.failed' || event.type === 'error') {
          throw new GrokError(502, event.error?.message ?? 'Grok stream failed');
        }
      }
    }
    return parse(schema, final || text);
  } catch (error) {
    if (stop.signal.aborted) throw new GrokError(504, `${plan.model} ${why}`);
    if (error instanceof GrokError) throw error;
    throw new GrokError(503, error instanceof Error ? error.message : 'Could not reach xAI');
  } finally {
    clearTimeout(total);
    clearTimeout(quiet);
  }
}

/** Whether a failed attempt is worth one more try (a refusal or a bad key isn't). */
function worthRetrying(error: unknown): boolean {
  if (!(error instanceof GrokError)) return true;
  return error.status === 400 || error.status === 404 || error.status === 429 || error.status >= 500;
}

/**
 * A structured call: messages in, schema-valid answer out, within `timeoutMs` in all. A stuck or
 * failed first attempt is tried once more: on the fast model with no long think, or on the big
 * model if the fast one turned the request down (a 400 or 404: an option it doesn't take).
 * `onReset` fires before the retry if text had already arrived, so a caller can start it over.
 */
export async function grokStream<S extends z.ZodType>(
  schema: S,
  messages: GrokMessage[],
  plan: GrokPlan,
  maxTokens: number,
  timeoutMs: number,
  onText?: (soFar: string) => void,
  onReset?: () => void,
): Promise<z.infer<S>> {
  const deadline = Date.now() + timeoutMs;
  let started = false;
  const heard = onText
    ? (soFar: string) => {
        started = true;
        onText(soFar);
      }
    : undefined;
  try {
    return await attempt(schema, messages, plan, maxTokens, timeoutMs, heard);
  } catch (error) {
    const left = deadline - Date.now();
    if (!worthRetrying(error) || left < RETRY_MIN_MS) throw error;
    const refused = error instanceof GrokError && (error.status === 400 || error.status === 404);
    const next: GrokPlan = refused ? { model: deepModel(), effort: 'low' } : { model: fastModel(), effort: 'none' };
    if (refused && plan.model === next.model) throw error;
    console.warn(`[grok] ${plan.model}/${plan.effort} failed (${error instanceof Error ? error.message.slice(0, 120) : 'error'}); trying ${next.model}/${next.effort}`);
    if (started) onReset?.();
    return attempt(schema, messages, next, maxTokens, left, onText);
  }
}

/** The same call without watching the text arrive. */
export function grokThink<S extends z.ZodType>(schema: S, messages: GrokMessage[], plan: GrokPlan, maxTokens: number, timeoutMs: number): Promise<z.infer<S>> {
  return grokStream(schema, messages, plan, maxTokens, timeoutMs);
}
