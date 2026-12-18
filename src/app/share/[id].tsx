import * as Clipboard from 'expo-clipboard';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, Share, View } from 'react-native';

import { Button, Group, Loader, PageHeader, Row, SheetScreen, T } from '@/components/ui';
import { Copy, Link, Plus, Send, Share2, Users, X } from '@/components/ui/icons';
import { noteAsText } from '@/domain/blocks';
import { useAuth } from '@/services/auth';
import { confirm } from '@/lib/dialog';
import { dmPartners, existingNoteLink, loadTeams, noteLink, postMessage, stopNoteLink, useTeams } from '@/services/social';
import { liveDocFor } from '@/services/liveDocs';
import { useNotes } from '@/state/notes';
import { useSettings } from '@/state/settings';
import { toast } from '@/state/ui';
import { useTheme } from '@/theme/ThemeProvider';

/** Share a note: into one of your teams, as a tentey.com link that opens in the app, or as text. */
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
  /** This note's live link: undefined while checking, null when there isn't one. */
  const [link, setLink] = useState<string | null | undefined>(undefined);
  const [linking, setLinking] = useState<'copy' | 'send' | 'off' | null>(null);

  useEffect(() => {
    if (user) void loadTeams().catch(() => {});
  }, [user]);
  useEffect(() => {
    if (user && id) void existingNoteLink(id).then(setLink).catch(() => setLink(null));
  }, [user, id]);

  if (!note) return null;
  const text = noteAsText(note);

  const send = async (teamId: string, name: string) => {
    setSending(teamId);
    try {
      await postMessage(teamId, '', note, undefined, null, undefined, await liveDocFor(teamId, note));
      toast(`Shared with ${name}`);
      router.back();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Couldn’t share it', { tone: 'warn' });
    } finally {
      setSending(null);
    }
  };

  /** Makes the link, or refreshes it so it shows the note as it is now. */
  const withLink = async (kind: 'copy' | 'send') => {
    if (!user) {
      router.push('/sign-in');
      return;
    }
    setLinking(kind);
    try {
      const url = await noteLink(note);
      setLink(url);
      if (kind === 'copy') {
        await Clipboard.setStringAsync(url);
        toast('Link copied. It opens in Tentey.');
      } else {
        // On iPhone the link goes in `url` only: putting it in the message too sends it twice.
        await Share.share(Platform.OS === 'ios' ? { url, message: `${note.title || 'A note'} on Tentey` } : { message: `${note.title || 'A note'} on Tentey\n${url}` });
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Couldn’t make a link', { tone: 'warn' });
    } finally {
      setLinking(null);
    }
  };

  const turnOff = async () => {
    if (!(await confirm('Turn off the link?', 'It stops opening for everyone who has it. Sharing again makes a new link.', 'Turn off', { destructive: true }))) return;
    setLinking('off');
    try {
      await stopNoteLink(note.id);
      setLink(null);
      toast('Link turned off');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Couldn’t turn it off', { tone: 'warn' });
    } finally {
      setLinking(null);
    }
  };
  const busy = (k: 'copy' | 'send' | 'off', Icon: typeof Copy) => (linking === k ? <Loader color={colors.textTertiary} size={4} /> : <Icon size={16} color={colors.textTertiary} />);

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

      <Group
        title="Link"
        footer={
          user
            ? 'Anyone with the link can read this note in the Tentey app, as it is when you share it. On the web they only see its title.'
            : 'Sign in to share a link to this note.'
        }
      >
        <Row icon={Link} label={link ? 'Copy link' : 'Copy a link'} right={busy('copy', Copy)} onPress={() => void withLink('copy')} />
        <Row icon={Share2} label="Send link…" right={busy('send', Send)} onPress={() => void withLink('send')} last={!link} />
        {link ? <Row icon={X} label="Turn off link" right={linking === 'off' ? <Loader color={colors.textTertiary} size={4} /> : undefined} onPress={() => void turnOff()} last /> : null}
      </Group>

      <Group title="Elsewhere">
        <Row icon={Copy} label="Copy as text" onPress={() => void Clipboard.setStringAsync(text).then(() => toast('Copied'))} />
        <Row icon={Share2} label="Share via…" onPress={() => void Share.share({ message: text, title: note.title })} last />
      </Group>
    </SheetScreen>
  );
}
