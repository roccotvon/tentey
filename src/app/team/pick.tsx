import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { View } from 'react-native';

import { NoteCard } from '@/components/notes/NoteCard';
import { PageHeader, SheetScreen } from '@/components/ui';
import { postMessage } from '@/services/social';
import { useNotes } from '@/state/notes';
import { toast, useUI } from '@/state/ui';

/** Pick one of your notes to drop into a team's channel (`channel`; none is General), or (`to=ask`) to send Tentey. */
export default function PickNote() {
  const { id, to, channel } = useLocalSearchParams<{ id?: string; to?: string; channel?: string }>();
  const notes = useNotes((s) => s.notes);
  const [busy, setBusy] = useState(false);
  const ready = useMemo(() => notes.filter((n) => n.status === 'ready').sort((a, b) => b.startedAt - a.startedAt).slice(0, 40), [notes]);

  return (
    <SheetScreen gap={18}>
      <PageHeader close title={to === 'ask' ? 'Send a note to Tentey' : 'Share a note'} />
      <View style={{ gap: 10 }}>
        {ready.map((n) => (
          <NoteCard
            key={n.id}
            note={n}
            onPress={async () => {
              if (to === 'ask') {
                useUI.getState().attach(n.id);
                return router.back();
              }
              if (busy || !id) return;
              setBusy(true);
              try {
                await postMessage(id, '', n, undefined, channel || null);
                router.back();
              } catch (e) {
                toast(e instanceof Error ? e.message : 'Couldn’t share it', { tone: 'warn' });
              } finally {
                setBusy(false);
              }
            }}
          />
        ))}
      </View>
    </SheetScreen>
  );
}
