import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { HoldButton, PageHeader, SheetScreen, T, Toggle } from '@/components/ui';
import { stopListening } from '@/features/listen/listener';
import { deleteAccount, useAuth } from '@/services/auth';
import { useChat, useNotes, useSegments } from '@/state/notes';
import { useSettings } from '@/state/settings';
import { toast } from '@/state/ui';
import { useTheme } from '@/theme/ThemeProvider';

const GONE = ['Your account and @username', 'Your notes saved in the cloud', 'Teams you run, and your messages in them', 'Your connector and texting links'];

/** Deleting the account: what goes, then press and hold to confirm. */
export default function DeleteAccount() {
  const { colors } = useTheme();
  const { user } = useAuth();
  const [wipeLocal, setWipeLocal] = useState(true);
  const [busy, setBusy] = useState(false);

  const go = async () => {
    setBusy(true);
    try {
      await stopListening();
      await deleteAccount();
      // The account's details live on the phone too: without this, signing in again quietly brings
      // back the old name and @username, so it looks like nothing was deleted.
      useSettings.getState().set({ name: '', username: '', about: { source: '', size: '', role: '', team: '' }, freeBusy: 'off', textRecaps: false });
      if (wipeLocal) {
        useNotes.getState().clear();
        useSegments.getState().clear();
        useChat.getState().clear();
      }
      toast('Your account is deleted');
      // Back to the start, the same as signing out (Home would still show the old account).
      router.dismissAll();
      router.replace('/onboarding');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Couldn’t delete the account', { tone: 'warn' });
      setBusy(false);
    }
  };

  return (
    <SheetScreen gap={22}>
      <PageHeader close title="Delete account" sub={user?.email ?? undefined} />
      <View style={[styles.card, { backgroundColor: colors.surface }]}>
        <T variant="footnote" weight="600" tone="secondary">
          This deletes
        </T>
        {GONE.map((g) => (
          <View key={g} style={styles.line}>
            <View style={[styles.dot, { backgroundColor: colors.danger }]} />
            <T variant="callout">{g}</T>
          </View>
        ))}
      </View>
      <View style={[styles.card, styles.row, { backgroundColor: colors.surface }]}>
        <T variant="callout" weight="500" style={{ flex: 1 }}>
          Also delete notes on this iPhone
        </T>
        <Toggle value={wipeLocal} onChange={setWipeLocal} label="Also delete notes on this iPhone" />
      </View>
      <View style={{ gap: 10, marginTop: 6 }}>
        <HoldButton label={busy ? 'Deleting…' : 'Hold to delete my account'} holding="Keep holding to delete" onDone={() => void go()} disabled={busy} />
        <T variant="caption" tone="tertiary" align="center">
          This can’t be undone.
        </T>
      </View>
    </SheetScreen>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 18, borderCurve: 'continuous', padding: 16, gap: 10 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  row: { flexDirection: 'row', alignItems: 'center' },
});
