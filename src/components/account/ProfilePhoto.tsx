import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';

import { PersonAvatar } from '@/components/teams/PersonAvatar';
import { PressableScale } from '@/components/ui';
import { ImagePlus } from '@/components/ui/icons';
import { showMenu } from '@/lib/menu';
import { pickPhoto } from '@/lib/teamPhoto';
import { useAuth } from '@/services/auth';
import { myProfile, people, setMyPhoto } from '@/services/social';
import { useSettings } from '@/state/settings';
import { toast } from '@/state/ui';
import { useTheme } from '@/theme/ThemeProvider';

/** Your own profile (with its picture), and a menu to choose a new picture or remove it. */
export function useMyPhoto() {
  const { user } = useAuth();
  const mine = people((s) => (user ? s.byId[user.id] : undefined));
  const fallback = useSettings((s) => s.name || s.username);

  useEffect(() => {
    if (user && !mine) void myProfile().catch(() => {});
  }, [user, mine]);

  const change = async (photo?: string | null) => {
    try {
      const next = photo === undefined ? await pickPhoto() : photo;
      if (next === null && photo === undefined) return;
      await setMyPhoto(next);
      toast(next ? 'Profile photo updated' : 'Profile photo removed', { tone: 'done' });
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Couldn’t change your photo', { tone: 'warn' });
    }
  };
  const menu = () =>
    mine?.photo
      ? showMenu(
          [
            { label: 'Choose a new photo', onPress: () => void change() },
            { label: 'Remove photo', destructive: true, onPress: () => void change(null) },
          ],
          'Profile photo',
        )
      : void change();

  return { mine, name: fallback, menu };
}

/** Your picture, large, with a badge: tap to choose a new one or remove it. */
export function ProfilePhoto({ size = 80 }: { size?: number }) {
  const { colors } = useTheme();
  const { mine, name, menu } = useMyPhoto();
  return (
    <View style={styles.hero}>
      <PressableScale haptic="tick" onPress={menu} accessibilityLabel={mine?.photo ? 'Change your profile photo' : 'Add a profile photo'}>
        <PersonAvatar person={mine} name={name} size={size} />
        <View style={[styles.badge, { backgroundColor: colors.accent, borderColor: colors.bg }]}>
          <ImagePlus size={13} color={colors.onAccent} strokeWidth={2.2} />
        </View>
      </PressableScale>
    </View>
  );
}

const styles = StyleSheet.create({
  hero: { alignItems: 'center', paddingTop: 4 },
  badge: { position: 'absolute', right: -4, bottom: -4, width: 26, height: 26, borderRadius: 13, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
});
