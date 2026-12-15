import * as Clipboard from 'expo-clipboard';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Share, View } from 'react-native';

import { Button, Group, Loader, PageHeader, Row, SheetScreen, T } from '@/components/ui';
import { Copy, Plus, Send, Share2, Users } from '@/components/ui/icons';
import { noteAsText } from '@/domain/blocks';
import { useAuth } from '@/services/auth';
import { dmPartners, loadTeams, postMessage, useTeams } from '@/services/social';
import { useNotes } from '@/state/notes';
import { useSettings } from '@/state/settings';
import { toast } from '@/state/ui';
import { useTheme } from '@/theme/ThemeProvider';

/** Share a note: into one of your teams, or out of the app as text. */
export default function ShareNote() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { colors } = useTheme();
  const note = useNotes((s) => s.notes.find((n) => n.id === id));
  const { user } = useAuth();
  const username = useSettings((s) => s.username);
  const teams = useTeams((s) => s.teams);
  const partners = dmPartners((s) => s.byTeam);
  const loaded = useTeams((s) => s.loaded);
  const [sending, setSending] = useState<string | null>(null);

  useEffect(() => {
    if (user) void loadTeams().catch(() => {});
  }, [user]);

  if (!note) return null;
  const text = noteAsText(note);

  const send = async (teamId: string, name: string) => {
    setSending(teamId);
    try {
      await postMessage(teamId, '', note);
      toast(`Shared with ${name}`);
      router.back();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Couldn’t share it', { tone: 'warn' });
    } finally {
      setSending(null);
    }
  };

  return (
    <SheetScreen gap={24}>
      <PageHeader close title="Share" sub={note.title || 'Untitled'} />

      {!user || !username ? (
        <View style={{ gap: 10, padding: 16, borderRadius: 18, backgroundColor: colors.surface }}>
          <T variant="headline">Share with your team</T>
          <T variant="footnote" tone="secondary">
            Pick a @username so teammates can add you, then share notes into a team in one tap.
          </T>
          <Button label={user ? 'Choose a username' : 'Sign in to share'} size="md" onPress={() => router.push(user ? '/username' : '/settings')} style={{ marginTop: 4 }} />
        </View>
      ) : (
        <Group title="Teams">
          {!loaded ? (
            <View style={{ paddingVertical: 18 }}>
              <Loader color={colors.textTertiary} size={5} />
            </View>
          ) : null}
          {teams.map((t) => (
            <Row
              key={t.id}
              icon={Users}
              label={t.kind === 'dm' ? (partners[t.id]?.name || (partners[t.id] ? `@${partners[t.id].username}` : 'Direct message')) : t.name}
              right={sending === t.id ? <Loader color={colors.textTertiary} size={4} /> : <Send size={16} color={colors.textTertiary} />}
              onPress={() => void send(t.id, t.kind === 'dm' ? partners[t.id]?.name || (partners[t.id] ? `@${partners[t.id].username}` : 'them') : t.name)}
            />
          ))}
          <Row icon={Plus} label="New team" onPress={() => router.push('/team/new')} last />
        </Group>
      )}

      <Group title="Elsewhere">
        <Row icon={Copy} label="Copy as text" onPress={() => void Clipboard.setStringAsync(text).then(() => toast('Copied'))} />
        <Row icon={Share2} label="Share via…" onPress={() => void Share.share({ message: text, title: note.title })} last />
      </Group>
    </SheetScreen>
  );
}
