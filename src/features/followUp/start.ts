import { router } from 'expo-router';

import { confirm } from '@/lib/dialog';
import { connectMail, loadMailAccounts, mailReady, providerName, useMail, type MailProvider } from '@/services/mail';
import { toast } from '@/state/ui';

/** Which provider to offer first: Gmail when this build has it, else Outlook. */
const offer = (): MailProvider | null => (mailReady('google') ? 'google' : mailReady('microsoft') ? 'microsoft' : null);

export const hasMail = () => Object.keys(useMail.getState().accounts).length > 0;

/**
 * The "send it once it's written" go-ahead. It lives here in memory, never in the route, so a link
 * from outside the app (tentey://compose?...) can open a draft but can never send one by itself.
 */
let armed: { noteId: string; at: number } | null = null;

/** True once, for the compose screen this flow just opened for `noteId`. */
export function takeAutosend(noteId: string | undefined): boolean {
  const a = armed;
  armed = null;
  return Boolean(a && noteId && a.noteId === noteId && Date.now() - a.at < 15_000);
}

/**
 * "Send the follow-up". With an email account connected, opens the email Tentey wrote. Without
 * one, asks to connect Gmail first, then carries on and sends it once it's written and has who
 * it's to (with a few seconds to cancel). Follow-ups only go from your own connected account.
 */
export async function startFollowUp(noteId: string, extra: Record<string, string> = {}) {
  if (!useMail.getState().loaded) await loadMailAccounts().catch(() => {});
  if (hasMail()) {
    router.push({ pathname: '/compose', params: { noteId, ...extra } });
    return;
  }
  const p = offer();
  if (!p) {
    toast('Email isn’t set up in this build yet.', { tone: 'warn' });
    return;
  }
  const name = providerName(p);
  const go = await confirm(`Connect ${name} to send it`, `Tentey sends the follow-up from your own ${name}, straight from your phone. It can send mail but never read it.`, `Connect ${name}`);
  if (!go) return;
  try {
    const email = await connectMail(p);
    if (!email) return;
    armed = { noteId, at: Date.now() };
    router.push({ pathname: '/compose', params: { ...extra, noteId } });
  } catch (e) {
    toast(e instanceof Error ? e.message : 'Couldn’t connect', { tone: 'warn' });
  }
}
