import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { TentTile } from '@/components/brand/TentMark';
import { Button, PageHeader, SheetScreen, T } from '@/components/ui';
import { useAuth } from '@/services/auth';
import { openNoteLink } from '@/services/social';
import { useNotes } from '@/state/notes';
import { useUI } from '@/state/ui';

/**
 * Where a tentey.com/n/<code> link lands. Signed in, the note opens read-only (with a button to keep
 * a copy), the same way a note shared into a team does. Signed out, it asks you to sign in first.
 */
export default function NoteLink() {
  const insets = useSafeAreaInsets();
  const { code } = useLocalSearchParams<{ code: string }>();
  const { user } = useAuth();
  const [state, setState] = useState<'loading' | 'gone' | 'failed'>('loading');
  const [tries, setTries] = useState(0);

  useEffect(() => {
    if (!user || !code) return;
    let live = true;
    openNoteLink(code)
      .then((got) => {
        if (!live) return;
        if (!got) return setState('gone');
        // Your own link: open your note itself when it's still on this phone.
        if (got.mine && useNotes.getState().notes.some((n) => n.id === got.note.id)) {
          router.replace({ pathname: '/note/[id]', params: { id: got.note.id } });
          return;
        }
        useUI.getState().view({ note: got.note, from: got.from });
        router.replace('/shared-note');
      })
      .catch(() => live && setState('failed'));
    return () => {
      live = false;
    };
  }, [user, code, tries]);

  const title = !user ? 'Someone shared a note with you' : state === 'loading' ? 'Opening the note…' : state === 'gone' ? 'This link was turned off' : 'Couldn’t open the note';
  const body = !user
    ? 'Sign in to read it. It takes a few seconds, and you can keep your own copy.'
    : state === 'gone'
      ? 'Ask whoever sent it to share it again.'
      : state === 'failed'
        ? 'Check your connection and try again.'
        : '';

  return (
    <SheetScreen gap={22} contentStyle={{ paddingTop: insets.top + 14 }}>
      <PageHeader close title="Shared note" />
      <View style={styles.hero}>
        <TentTile size={72} />
        <T variant="serifTitle" align="center">
          {title}
        </T>
        {body ? (
          <T variant="callout" tone="secondary" align="center" style={{ maxWidth: 300 }}>
            {body}
          </T>
        ) : null}
      </View>
      {!user ? <Button label="Sign in to read it" onPress={() => router.push('/sign-in')} /> : null}
      {user && state === 'failed' ? <Button label="Try again" onPress={() => {
            setState('loading');
            setTries((n) => n + 1);
          }} /> : null}
    </SheetScreen>
  );
}

const styles = StyleSheet.create({
  hero: { alignItems: 'center', gap: 12, paddingTop: 12 },
});
