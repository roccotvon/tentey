/**
 * Whether an account is paying (or in its free trial), asked of RevenueCat on the server so the
 * paid APIs can't be used by skipping the paywall in the app.
 *
 * The app's RevenueCat app user id is the Supabase user id (the app's RevenueCat
 * `logIn(user.id)`), and the entitlement is `pro`. A trial shows up as `pro` with
 * `expires_date` at the end of the trial, so it counts. v1 lists expired entitlements too, so the
 * date is compared here.
 *
 * Server env:
 *   REVENUECAT_SECRET_KEY    the RevenueCat secret API key (v1)
 *   PAID_BYPASS_USER_IDS     optional, comma-separated Supabase user ids treated as paying (TestFlight testers)
 */

import { env, list } from './http.js';

const ENTITLEMENT = 'pro';

export type Entitlement = 'active' | 'inactive' | 'unknown';

/** Active answers are trusted for 5 minutes, inactive ones for 30 s so a fresh purchase works almost at once. */
const ACTIVE_MS = 5 * 60_000;
const INACTIVE_MS = 30_000;
/** If RevenueCat can't be reached, an account seen paying in the last day keeps working. */
const LAST_KNOWN_MS = 24 * 60 * 60_000;

const cache = new Map<string, { answer: 'active' | 'inactive'; until: number; paidUntil: number; checkedAt: number }>();

export async function entitlement(userId: string): Promise<Entitlement> {
  if (list('PAID_BYPASS_USER_IDS').includes(userId)) return 'active';
  const now = Date.now();
  const known = cache.get(userId);
  if (known && known.until > now) return known.answer;

  const key = env('REVENUECAT_SECRET_KEY');
  if (!key) {
    // A deployment without the key would lock every paying customer out; say so loudly instead.
    console.error('[entitlement] REVENUECAT_SECRET_KEY is not set: subscriptions are NOT being checked');
    return 'active';
  }

  let res: Response;
  try {
    res = await fetch(`https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(userId)}`, {
      headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(4000),
    });
  } catch {
    return lastKnown(known, now);
  }
  if (res.status === 401 || res.status === 403) {
    // A wrong or revoked key: the same as no key. Logged so it's fixed fast.
    console.error(`[entitlement] RevenueCat refused the secret key (${res.status}): subscriptions are NOT being checked`);
    return 'active';
  }
  if (!res.ok) return lastKnown(known, now);

  const body = (await res.json().catch(() => null)) as {
    subscriber?: { entitlements?: Record<string, { expires_date?: string | null; grace_period_expires_date?: string | null }> };
  } | null;
  if (!body?.subscriber) return lastKnown(known, now);
  const e = body.subscriber.entitlements?.[ENTITLEMENT];
  const paidUntil = !e
    ? 0
    : e.expires_date === null || e.expires_date === undefined
      ? Number.POSITIVE_INFINITY
      : Math.max(Date.parse(e.expires_date) || 0, Date.parse(e.grace_period_expires_date ?? '') || 0);
  const answer = paidUntil > now ? 'active' : 'inactive';
  cache.set(userId, {
    answer,
    until: answer === 'active' ? Math.min(now + ACTIVE_MS, paidUntil) : now + INACTIVE_MS,
    paidUntil: answer === 'active' ? paidUntil : known?.paidUntil ?? 0,
    checkedAt: now,
  });
  if (cache.size > 5000) for (const [k, v] of cache) if (v.until <= now) cache.delete(k);
  return answer;
}

/** RevenueCat didn't answer: keep a recently paying account working, otherwise say we couldn't tell. */
function lastKnown(known: { answer: string; paidUntil: number; checkedAt: number } | undefined, now: number): Entitlement {
  if (known && known.paidUntil > now - LAST_KNOWN_MS && known.checkedAt > now - LAST_KNOWN_MS) return 'active';
  return 'unknown';
}
