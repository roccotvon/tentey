import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';

import { Button, PressableScale, T } from '@/components/ui';
import { confirm } from '@/lib/dialog';
import { acceptRequest, blockUser, declineRequest, people, type Team } from '@/services/social';
import { toast } from '@/state/ui';
import { useTheme } from '@/theme/ThemeProvider';

/**
 * Sits where the message box goes in a chat you haven't accepted: someone you don't share a team
 * with messaged you, or added you to their team. You read what they sent, then accept, delete or
 * block. They aren't told which.
 */
export function RequestBar({ team }: { team: Team }) {
  const { colors } = useTheme();
  const asker = people((s) => (team.invitedBy ? s.byId[team.invitedBy] : undefined));
  const [busy, setBusy] = useState<'accept' | 'delete' | 'block' | null>(null);
  const who = asker ? asker.name || `@${asker.username}` : 'Someone';
  const handle = asker ? `@${asker.username}` : null;

  const run = async (kind: 'accept' | 'delete' | 'block', fn: () => Promise<void>, done?: string) => {
    setBusy(kind);
    try {
      await fn();
      if (done) toast(done);
      if (kind !== 'accept') router.back();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Something went wrong. Try again.', { tone: 'warn' });
    } finally {
      setBusy(null);
    }
  };

  const block = async () => {
    if (!team.invitedBy) return;
    const ok = await confirm(`Block ${handle ?? who}?`, 'They can’t message you or add you to teams, and you won’t see what they post. They aren’t told.', 'Block', { destructive: true });
    if (!ok) return;
    const id = team.invitedBy;
    await run('block', async () => {
      await blockUser(id);
      await declineRequest(team.id);
    }, 'Blocked');
  };

  return (
    <Animated.View entering={FadeIn.duration(200)} style={[styles.box, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <View style={{ gap: 4 }}>
        <T variant="headline" align="center">
          {team.kind === 'dm' ? `${who} wants to message you` : `${who} added you to ${team.name}`}
        </T>
        <T variant="footnote" tone="secondary" align="center">
          {handle ? `${handle} · ` : ''}You don’t share a team yet. Accept to reply, or delete it and they can’t ask again for 30 days.
        </T>
      </View>
      <View style={styles.buttons}>
        <Button label="Delete" variant="secondary" size="md" loading={busy === 'delete'} disabled={Boolean(busy)} onPress={() => void run('delete', () => declineRequest(team.id), 'Request deleted')} style={{ flex: 1 }} />
        <Button label="Accept" size="md" loading={busy === 'accept'} disabled={Boolean(busy)} onPress={() => void run('accept', () => acceptRequest(team.id))} style={{ flex: 1 }} />
      </View>
      {team.invitedBy ? (
        <PressableScale onPress={() => void block()} disabled={Boolean(busy)} hitSlop={8} style={{ alignSelf: 'center' }}>
          <T variant="footnote" weight="600" style={{ color: colors.danger }}>
            Block {handle ?? who}
          </T>
        </PressableScale>
      ) : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  box: { marginHorizontal: 12, marginTop: 6, padding: 16, gap: 14, borderRadius: 22, borderWidth: StyleSheet.hairlineWidth },
  buttons: { flexDirection: 'row', gap: 10 },
});
