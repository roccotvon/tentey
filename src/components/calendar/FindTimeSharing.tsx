import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';

import { PressableScale, T } from '@/components/ui';
import { CalendarClock } from '@/components/ui/icons';
import { menu } from '@/lib/dialog';
import { useCalendar } from '@/services/calendar';
import { loadShare, setShare, SHARE_LABEL, type Share } from '@/services/freeBusy';
import { useSettings } from '@/state/settings';
import { toast } from '@/state/ui';
import { useTheme } from '@/theme/ThemeProvider';

/** Who can find a time with you. Off until you turn it on. */
export function YourSharing() {
  const { colors } = useTheme();
  const share = useSettings((s) => s.freeBusy);
  const signedIn = useSettings((s) => Boolean(s.username));
  useEffect(() => {
    if (signedIn) void loadShare().catch(() => undefined);
  }, [signedIn]);
  if (!signedIn) return null;
  return (
    <PressableScale scaleTo={0.99} onPress={() => pickShare()} style={[styles.mine, { backgroundColor: colors.surface }]}>
      <CalendarClock size={18} color={colors.textSecondary} strokeWidth={1.8} />
      <View style={{ flex: 1 }}>
        <T variant="callout" weight="500">
          Who can find a time with you
        </T>
        <T variant="caption" tone="tertiary">
          {SHARE_LABEL[share]}
        </T>
      </View>
    </PressableScale>
  );
}

/** Asks who can see when you're free, and saves it. */
export function pickShare() {
  const choose = (s: Share) => () =>
    void setShare(s, Object.values(useCalendar.getState().byDay).flat())
      .then(() => toast(s === 'off' ? 'No one can see when you’re free' : 'Shared: when you’re busy, never what it is'))
      .catch((e) => toast(e instanceof Error ? e.message : 'Couldn’t change it', { tone: 'warn' }));
  menu(
    [
      { label: SHARE_LABEL.chats, onPress: choose('chats') },
      { label: SHARE_LABEL.anyone, onPress: choose('anyone') },
      { label: SHARE_LABEL.off, onPress: choose('off') },
    ],
    'Who can see when you’re free? Only busy times are shared, never what they are.',
  );
}

const styles = StyleSheet.create({
  mine: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 14, padding: 14, marginTop: 8 },
});
