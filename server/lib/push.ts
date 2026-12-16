/**
 * Push notifications through Expo's push service, for team chat: a teammate's message or an
 * agent's reply. Tokens live in push_tokens (one row per device); a token Apple says is gone is
 * deleted so it isn't tried again.
 *
 * Server env (optional): EXPO_ACCESS_TOKEN, if the Expo project turns on enhanced push security.
 */

import { dropPushTokens, memberPushTokens, userPushTokens } from './db.js';
import { env } from './http.js';

type Push = { to: string; title: string; body: string; data: Record<string, string>; sound: 'default'; threadId: string };

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Sends one notification to every device of these people. Never throws. */
export async function pushToUsers(userIds: string[], title: string, body: string, data: Record<string, string>): Promise<void> {
  try {
    await send(await userPushTokens(userIds), title, body, data);
  } catch (error) {
    console.warn('push failed', error instanceof Error ? error.message : error);
  }
}

async function send(tokens: string[], title: string, body: string, data: Record<string, string>): Promise<void> {
  if (!tokens.length) return;
  const threadId = data.url ?? data.kind ?? 'tentey';
  const messages: Push[] = tokens.map((to) => ({ to, title: clip(title, 80), body: clip(body, 180), data, sound: 'default', threadId }));
  const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json' };
  const access = env('EXPO_ACCESS_TOKEN');
  if (access) headers.Authorization = `Bearer ${access}`;
  const gone: string[] = [];
  // Expo takes at most 100 messages a request.
  for (let i = 0; i < messages.length; i += 100) {
    const batch = messages.slice(i, i + 100);
    const res = await fetch('https://exp.host/--/api/v2/push/send', { method: 'POST', headers, body: JSON.stringify(batch), signal: AbortSignal.timeout(8_000) });
    const out = (await res.json().catch(() => null)) as { data?: { status: string; details?: { error?: string } }[] } | null;
    out?.data?.forEach((t, j) => {
      if (t.status === 'error' && t.details?.error === 'DeviceNotRegistered') gone.push(batch[j].to);
    });
  }
  if (gone.length) await dropPushTokens(gone);
}

/** Sends one notification to every device of every team member except `exceptUser`. Never throws. */
/** `dm`: it's a direct message, so tapping it opens the DM. */
export async function pushToTeam(teamId: string, exceptUser: string | null, title: string, body: string, dm = false): Promise<void> {
  try {
    const url = dm ? `/dm/${teamId}` : `/team/${teamId}`;
    await send(await memberPushTokens(teamId, exceptUser), title, body, { url, kind: dm ? 'dm' : 'team' });
  } catch (error) {
    console.warn('push failed', error instanceof Error ? error.message : error);
  }
}
