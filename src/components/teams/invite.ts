import { Platform, Share } from 'react-native';

import { teamInviteLink } from '@/services/social';
import { toast } from '@/state/ui';

/**
 * Opens the share sheet with the team's tentey.com invite link. On iPhone it shares the link alone,
 * so Messages shows the team's preview card (name, picture, size) instead of a sentence and a bare URL.
 */
export async function shareInvite(teamId: string, teamName: string) {
  try {
    const url = await teamInviteLink(teamId);
    await Share.share(Platform.OS === 'ios' ? { url } : { message: `Join ${teamName} on Tentey: ${url}` });
  } catch (e) {
    toast(e instanceof Error ? e.message : 'Couldn’t share the link', { tone: 'warn' });
  }
}
