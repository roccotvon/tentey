/**
 * Shared plumbing for every endpoint: env reading, CORS, JSON replies, the Supabase session check
 * that keeps the paid APIs behind real accounts, the RevenueCat subscription check, and a per-user
 * rate limit. There are no guest sessions: every Tentey endpoint takes a signed-in account with an active `pro` entitlement.
 */

import { dbReady, useDaily, useFree, useGlobal, type DailyKind, type FreeKind } from './db.js';
import { entitlement } from './entitlement.js';

export function env(name: string): string | undefined {
  const v = process.env[name]?.trim();
  return v ? v : undefined;
}

export function list(name: string): string[] {
  return (env(name) ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function corsHeaders(request: Request): Record<string, string> {
  const allowed = list('ALLOWED_ORIGINS');
  const origin = request.headers.get('origin');
  const allowOrigin = !allowed.length ? '*' : origin && allowed.includes(origin) ? origin : allowed[0];
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, Accept, X-Hint, X-Mode',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

export function json(request: Request, status: number, body: unknown, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...corsHeaders(request), ...extra },
  });
}

/** Reads a JSON body up to `maxChars` and validates it. Returns the data, or a response to send back. */
export async function readJson<T>(
  request: Request,
  maxChars: number,
  schema: { safeParse: (v: unknown) => { success: true; data: T } | { success: false; error: { issues: unknown[] } } },
): Promise<{ data: T } | { error: Response }> {
  const length = Number(request.headers.get('content-length') ?? 0);
  if (length > maxChars * 4) return { error: json(request, 413, { error: 'Request too large' }) };
  const raw = await request.text().catch(() => '');
  if (raw.length > maxChars) return { error: json(request, 413, { error: 'Request too large' }) };
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return { error: json(request, 400, { error: 'Body must be JSON' }) };
  }
  const r = schema.safeParse(body);
  if (!r.success) {
    // Logged so a request the app built wrong shows up in the runtime errors, not just on the phone.
    console.error(`[request] ${new URL(request.url).pathname} rejected: ${JSON.stringify(r.error.issues.slice(0, 3)).slice(0, 500)}`);
    return { error: json(request, 400, { error: 'Invalid request', issues: r.error.issues.slice(0, 5) }) };
  }
  return { data: r.data };
}

type Session = { id: string };

/**
 * Sessions checked in the last minute, by token. Within a minute the answer is the same, and each
 * check costs a round trip to Supabase. Memory of this function instance only.
 */
const SEEN_MS = 60_000;
const seen = new Map<string, { session: Session; until: number }>();

/** Asks Supabase whether the bearer token is a live, non-anonymous session. Returns who it is, or null. */
export async function verifySession(request: Request): Promise<Session | null> {
  // Local development only: never honoured on the production deployment.
  if (env('REQUIRE_AUTH') === 'false' && process.env.VERCEL_ENV !== 'production') return { id: 'local' };
  const base = env('SUPABASE_URL');
  const key = env('SUPABASE_PUBLISHABLE_KEY');
  if (!base || !key) return null; // fail closed: no config, no free AI
  const auth = request.headers.get('authorization') ?? '';
  if (!/^Bearer [A-Za-z0-9._-]{20,}$/.test(auth)) return null;
  const known = seen.get(auth);
  if (known && known.until > Date.now()) return known.session;
  const session = await askSupabase(base, key, auth);
  if (session) {
    seen.set(auth, { session, until: Date.now() + SEEN_MS });
    if (seen.size > 2000) for (const [k, v] of seen) if (v.until <= Date.now()) seen.delete(k);
  } else seen.delete(auth);
  return session;
}

async function askSupabase(base: string, key: string, auth: string): Promise<Session | null> {
  try {
    const res = await fetch(`${base.replace(/\/$/, '')}/auth/v1/user`, {
      headers: { Authorization: auth, apikey: key },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const user = (await res.json().catch(() => null)) as { id?: unknown; is_anonymous?: unknown } | null;
    if (!user || typeof user.id !== 'string') return null;
    if (user.is_anonymous === true) return null;
    return { id: user.id };
  } catch {
    return null;
  }
}

/**
 * Per-user request budget, kept in the function instance's memory. Vercel reuses warm instances,
 * so this stops one account hammering the API in a loop; a Vercel Firewall rate limit (per IP) and
 * the providers' spend caps back it up.
 */
const WINDOW_MS = 60_000;
const hits = new Map<string, number[]>();

export function overLimit(key: string, limit: number): boolean {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= limit) {
    hits.set(key, recent);
    return true;
  }
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 5000) {
    for (const [k, v] of hits) if (!v.some((t) => now - t < WINDOW_MS)) hits.delete(k);
  }
  return false;
}

/**
 * The checks every POST endpoint runs first. Returns a response to send straight back (preflight,
 * wrong method, foreign origin, no session, no subscription, too many calls), or null to go on.
 *
 * Tentey is freemium. With `free`, an account without Pro may still call, up to a monthly allowance
 * of that kind (FREE_<KIND>_PER_MONTH, defaults in FREE_CAPS); past it the answer is 402
 * { code: 'limit', kind }. Without `free`, Pro is required: 402 { code: 'paywall' }. If RevenueCat
 * or the usage count can't be reached it's 503 { code: 'retry' }.
 */
/**
 * Tentey is free for now: no subscription check and no monthly allowance, only the per-minute rate
 * limit. Set PAID_PLANS=on to bring back Pro and the free allowance below.
 */
export const paidPlans = () => env('PAID_PLANS') === 'on';

const FREE_CAPS: Record<FreeKind, number> = { notes: 20, ask: 30, transcribe: 600, day: 31 };

export function freeCap(kind: FreeKind): number {
  const n = Number(env(`FREE_${kind.toUpperCase()}_PER_MONTH`));
  return Number.isFinite(n) && n >= 0 && env(`FREE_${kind.toUpperCase()}_PER_MONTH`) ? n : FREE_CAPS[kind];
}

/** Whether a user without Pro can make one more `kind` call this month (and counts it). */
export async function freeAllowed(userId: string, kind: FreeKind): Promise<boolean | 'unknown'> {
  if (!dbReady()) return true; // No database configured (local dev): nothing to count against.
  try {
    return await useFree(userId, kind, freeCap(kind));
  } catch {
    return 'unknown';
  }
}

/**
 * The daily spend cap: how many AI calls of each kind one account can make in a UTC day. Far above
 * normal use (transcribe is one call per 3 minutes of audio, so 400 is 20 hours); it stops a runaway
 * script or a stolen session from running up the AI bill. Override with DAILY_<KIND> (e.g. DAILY_ASK).
 */
const DAILY_CAPS: Record<DailyKind, number> = { notes: 150, ask: 200, transcribe: 400, day: 40, text: 60, notify: 500 };

export function dailyCap(kind: DailyKind): number {
  const raw = env(`DAILY_${kind.toUpperCase()}`);
  const n = Number(raw);
  return raw && Number.isFinite(n) && n >= 0 ? n : DAILY_CAPS[kind];
}

/**
 * The budget for the whole service: text-model calls (Ask, notes, day, skills, email drafts) across
 * every account in a UTC day. Per-account caps stop one account; this stops a crowd of new ones.
 * Override with GLOBAL_DAILY_AI. Transcription is cheap and isn't counted here.
 */
export function globalCap(): number {
  const raw = env('GLOBAL_DAILY_AI');
  const n = Number(raw);
  return raw && Number.isFinite(n) && n >= 0 ? n : 20_000;
}

export async function guard(request: Request, perMinute = 20, opts: { paid?: boolean; free?: FreeKind; daily?: 'text' | 'notify' } = {}): Promise<Response | null> {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(request) });
  if (request.method !== 'POST') return json(request, 405, { error: 'Method not allowed' }, { Allow: 'POST, OPTIONS' });

  // A browser on another site: refuse instead of only withholding the CORS header (the call would still be billed).
  const origin = request.headers.get('origin');
  const allowedOrigins = list('ALLOWED_ORIGINS');
  if (origin && allowedOrigins.length && !allowedOrigins.includes(origin)) return json(request, 403, { error: 'Origin not allowed' });

  const session = await verifySession(request);
  if (!session) return json(request, 401, { error: 'Sign in required' });

  if (paidPlans() && opts.paid !== false && session.id !== 'local') {
    const paid = await entitlement(session.id);
    if (paid === 'unknown') return json(request, 503, { error: "Couldn't check your subscription", code: 'retry' }, { 'Retry-After': '10' });
    if (paid === 'inactive') {
      if (!opts.free) return json(request, 402, { error: 'Subscription required', code: 'paywall' });
      const ok = await freeAllowed(session.id, opts.free);
      if (ok === 'unknown') return json(request, 503, { error: "Couldn't check your free allowance", code: 'retry' }, { 'Retry-After': '10' });
      if (!ok) return json(request, 402, { error: 'Free allowance used up for this month', code: 'limit', kind: opts.free });
    }
  }

  const limit = Number(env('RATE_LIMIT_PER_MINUTE')) || perMinute;
  if (overLimit(`${new URL(request.url).pathname}:${session.id}`, limit)) {
    return json(request, 429, { error: 'Slow down' }, { 'Retry-After': '60' });
  }

  // The daily cap. If the count can't be reached the call goes ahead: a database hiccup shouldn't
  // stop someone's meeting from being written up.
  const kind: DailyKind | undefined = opts.free ?? opts.daily;
  if (kind && session.id !== 'local' && dbReady()) {
    const ok = await useDaily(session.id, kind, dailyCap(kind)).catch((error: unknown) => {
      console.warn('daily cap check failed', error instanceof Error ? error.message : error);
      return true;
    });
    if (!ok) return json(request, 429, { error: 'Daily limit reached', code: 'daily', kind }, { 'Retry-After': '3600' });
  }
  // The service-wide budget, for text-model calls. Before the spend-caps upgrade the function
  // doesn't exist and the call goes ahead, like the per-account check.
  if (opts.free && opts.free !== 'transcribe' && session.id !== 'local' && dbReady()) {
    const ok = await useGlobal(globalCap()).catch(() => true);
    if (!ok) return json(request, 503, { error: 'Tentey is very busy today. Try again later.', code: 'busy' }, { 'Retry-After': '3600' });
  }
  return null;
}
