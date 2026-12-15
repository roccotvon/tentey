/**
 * Grok (xAI) for text: the same structured calls brain.ts makes, over xAI's Responses API
 * (POST /v1/responses) with a JSON Schema answer format built from the Zod schema. The answer is
 * validated again with Zod, so a malformed reply never reaches a caller.
 *
 * Server env:
 *   XAI_API_KEY      required (the same key as transcription)
 *   XAI_TEXT_MODEL   default grok-4.7
 */

import { z } from 'zod';

import { env } from './http.js';

const BASE = 'https://api.x.ai/v1';

export type GrokEffort = 'low' | 'medium' | 'high' | 'xhigh';
export type GrokMessage = { role: 'system' | 'user' | 'assistant'; content: string };

export class GrokError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export const grokModel = () => env('XAI_TEXT_MODEL') ?? 'grok-4.7';
export const grokReady = () => Boolean(env('XAI_API_KEY'));

/** The Zod schema as plain JSON Schema (no $schema header, which the API doesn't need). */
function jsonSchema(schema: z.ZodType): Record<string, unknown> {
  const { $schema: _drop, ...rest } = z.toJSONSchema(schema, { target: 'draft-2020-12' }) as Record<string, unknown>;
  return rest;
}

function body(messages: GrokMessage[], schema: z.ZodType, effort: GrokEffort, maxTokens: number, stream: boolean) {
  return JSON.stringify({
    model: grokModel(),
    input: messages,
    reasoning: { effort },
    max_output_tokens: maxTokens,
    text: { format: { type: 'json_schema', name: 'answer', schema: jsonSchema(schema) } },
    store: false,
    ...(stream ? { stream: true } : {}),
  });
}

async function post(payload: string, timeoutMs: number): Promise<Response> {
  const res = await fetch(`${BASE}/responses`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env('XAI_API_KEY') ?? ''}`, 'Content-Type': 'application/json' },
    body: payload,
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new GrokError(res.status, (await res.text().catch(() => '')).slice(0, 400));
  return res;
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

/** One structured call: messages in, schema-valid answer out. */
export async function grokThink<S extends z.ZodType>(schema: S, messages: GrokMessage[], effort: GrokEffort, maxTokens: number, timeoutMs: number): Promise<z.infer<S>> {
  const res = await post(body(messages, schema, effort, maxTokens, false), timeoutMs);
  return parse(schema, outputText((await res.json()) as Parameters<typeof outputText>[0]));
}

/** The same call streamed: onText gets the JSON text as it grows; resolves with the parsed answer. */
export async function grokStream<S extends z.ZodType>(
  schema: S,
  messages: GrokMessage[],
  effort: GrokEffort,
  maxTokens: number,
  timeoutMs: number,
  onText: (soFar: string) => void,
): Promise<z.infer<S>> {
  const res = await post(body(messages, schema, effort, maxTokens, true), timeoutMs);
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
        text += event.delta;
        onText(text);
      } else if (event.type === 'response.completed' && event.response) {
        final = outputText(event.response);
      } else if (event.type === 'response.failed' || event.type === 'error') {
        throw new GrokError(502, event.error?.message ?? 'Grok stream failed');
      }
    }
  }
  return parse(schema, final || text);
}
