/**
 * GET /api/health: is the deployment up, and which keys does it have. Says only whether each is
 * set, never its value. No session needed.
 */

import { brainModel } from '../lib/brain.js';
import { corsHeaders, env, json } from '../lib/http.js';

export const config = { maxDuration: 5 };

async function handle(request: Request): Promise<Response> {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(request) });
  if (request.method !== 'GET' && request.method !== 'HEAD') return json(request, 405, { error: 'Method not allowed' }, { Allow: 'GET, OPTIONS' });
  return json(request, 200, {
    ok: true,
    model: brainModel(),
    configured: {
      supabase: Boolean(env('SUPABASE_URL') && env('SUPABASE_PUBLISHABLE_KEY')),
      xai: Boolean(env('XAI_API_KEY') ?? env('XAI_KEY')),
      anthropic: Boolean(env('ANTHROPIC_API_KEY')),
      revenuecat: Boolean(env('REVENUECAT_SECRET_KEY')),
    },
  });
}

export default { fetch: handle };
