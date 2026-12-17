/**
 * GET /api/health: is the deployment up, and which keys does it have. Says only whether each is
 * set, never its value. No session needed.
 *
 * `?deep=1` also asks the text model for a tiny structured answer, so a deploy can prove the model
 * key works end to end. Limited to two a minute per instance, and it says only whether it worked.
 */

import { z } from 'zod';

import { brainFailure, brainModel, brainReady, think } from '../lib/brain.js';
import { sendblueReady } from '../lib/sendblue.js';
import { corsHeaders, env, json, overLimit } from '../lib/http.js';

export const config = { maxDuration: 30 };

const Ping = z.object({ ok: z.boolean() });

async function deepCheck(): Promise<{ model: 'ok' | 'failed' | 'busy' | 'unconfigured'; detail?: string }> {
  if (!brainReady()) return { model: 'unconfigured' };
  if (overLimit('health:deep', 2)) return { model: 'busy' };
  try {
    const r = await think({ schema: Ping, system: 'Answer with {"ok": true}.', messages: [{ role: 'user', content: 'ping' }], effort: 'low', quick: true, maxTokens: 2_000, timeoutMs: 20_000 });
    return { model: r.ok ? 'ok' : 'failed' };
  } catch (error) {
    return { model: 'failed', detail: brainFailure(error, 'Health').body.code ?? 'error' };
  }
}

async function handle(request: Request): Promise<Response> {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(request) });
  if (request.method !== 'GET' && request.method !== 'HEAD') return json(request, 405, { error: 'Method not allowed' }, { Allow: 'GET, OPTIONS' });
  const deep = new URL(request.url).searchParams.get('deep') === '1' ? await deepCheck() : undefined;
  return json(request, 200, {
    ok: true,
    ...(deep ? { check: deep } : {}),
    model: brainModel(),
    configured: {
      supabase: Boolean(env('SUPABASE_URL') && env('SUPABASE_PUBLISHABLE_KEY')),
      xai: Boolean(env('XAI_API_KEY') ?? env('XAI_KEY')),
      anthropic: Boolean(env('ANTHROPIC_API_KEY')),
      provider: env('ANTHROPIC_API_KEY') && env('BRAIN_PROVIDER') !== 'xai' ? 'anthropic' : 'xai',
      revenuecat: Boolean(env('REVENUECAT_SECRET_KEY')),
      // The app shows "Text Tentey" only when this is on.
      texting: sendblueReady() && Boolean(env('SENDBLUE_FROM_NUMBER')),
    },
  });
}

export default { fetch: handle };
