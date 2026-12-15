import { Share } from 'react-native';

import { teamInviteLink } from '@/services/social';
import { toast } from '@/state/ui';

/** Opens the share sheet with the team's tentey.com invite link. */
export async function shareInvite(teamId: string, teamName: string) {
  try {
    const url = await teamInviteLink(teamId);
    await Share.share({ message: `Join ${teamName} on Tentey: ${url}`, url });
  } catch (e) {
    toast(e instanceof Error ? e.message : 'Couldn’t share the link', { tone: 'warn' });
  }
}
