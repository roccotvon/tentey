import { useEffect, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';

import { Button, T } from '@/components/ui';
import { cleanUsername, myProfile, saveProfile, USERNAME, usernameFree } from '@/services/social';
import { useSettings } from '@/state/settings';
import { toast } from '@/state/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { type as typeScale } from '@/theme/tokens';

/** Your name and the @username teammates find you by. Used by the profile sheet and onboarding. */
export function ProfileForm({ onSaved, cta = 'Save' }: { onSaved: () => void; cta?: string }) {
  const { colors } = useTheme();
  const settings = useSettings();
  const [name, setName] = useState(settings.name);
  const [username, setUsername] = useState(settings.username || cleanUsername(settings.name).replace(/[^a-z0-9_.]/g, ''));
  const [free, setFree] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const u = cleanUsername(username);
  const valid = USERNAME.test(u);

  useEffect(() => {
    void myProfile()
      .then((p) => {
        if (p) {
          setUsername(p.username);
          if (p.name) setName(p.name);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    setFree(null);
    if (!valid) return;
    const t = setTimeout(() => void usernameFree(u).then(setFree), 350);
    return () => clearTimeout(t);
  }, [u, valid]);

  const save = async () => {
    setSaving(true);
    try {
      await saveProfile(u, name);
      if (name.trim()) settings.set({ name: name.trim() });
      toast(`You’re @${u}`);
      onSaved();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Couldn’t save that', { tone: 'warn' });
    } finally {
      setSaving(false);
    }
  };

  const hint = !u ? '3 to 20 letters, numbers, dots or underscores.' : !valid ? 'Use 3 to 20 letters, numbers, dots or underscores.' : free === null ? 'Checking…' : free ? 'Available' : 'Taken. Try another.';

  return (
    <View style={{ gap: 22 }}>
      <View style={{ gap: 8 }}>
        <T variant="footnote" tone="secondary" weight="500">
          Name
        </T>
        <TextInput
          value={name}
          onChangeText={setName}
          placeholder="Your name"
          placeholderTextColor={colors.textTertiary}
          textContentType="name"
          style={[typeScale.body, styles.input, { color: colors.text, backgroundColor: colors.surface }]}
        />
      </View>
      <View style={{ gap: 8 }}>
        <T variant="footnote" tone="secondary" weight="500">
          Username
        </T>
        <View style={[styles.input, styles.at, { backgroundColor: colors.surface }]}>
          <T variant="body" tone="tertiary">
            @
          </T>
          <TextInput
            value={username}
            onChangeText={(t) => setUsername(cleanUsername(t))}
            placeholder="username"
            placeholderTextColor={colors.textTertiary}
            autoCapitalize="none"
            autoCorrect={false}
            textContentType="username"
            maxLength={20}
            style={[typeScale.body, { flex: 1, color: colors.text, paddingVertical: 0 }]}
          />
        </View>
        <T variant="caption" tone={valid && free === false ? 'danger' : 'tertiary'}>
          {hint}
        </T>
      </View>
      <Button label={cta} loading={saving} disabled={!valid || free === false} onPress={save} />
    </View>
  );
}

const styles = StyleSheet.create({
  input: { height: 52, borderRadius: 14, paddingHorizontal: 16 },
  at: { flexDirection: 'row', alignItems: 'center', gap: 2 },
});
