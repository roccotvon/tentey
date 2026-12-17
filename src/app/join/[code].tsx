import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { TentTile } from '@/components/brand/TentMark';
import { Monogram } from '@/components/teams/Monogram';
import { Button, PageHeader, SheetScreen, T } from '@/components/ui';
import { useAuth } from '@/services/auth';
import { invitePreview, joinTeam, useTeams } from '@/services/social';
import { toast } from '@/state/ui';

/** Where a tentey.com/join/<code> link lands: see the team, tap Join. */
export default function Join() {
  const insets = useSafeAreaInsets();
  const { code } = useLocalSearchParams<{ code: string }>();
  const { user } = useAuth();
  const [team, setTeam] = useState<{ id: string; name: string; members: number } | null | undefined>(undefined);
  const [joining, setJoining] = useState(false);
  const already = useTeams((s) => (team ? s.teams.some((t) => t.id === team.id) : false));

  useEffect(() => {
    if (!user || !code) return;
    void invitePreview(code)
      .then(setTeam)
      .catch(() => setTeam(null));
  }, [user, code]);

  const join = async () => {
    if (!code || !team) return;
    setJoining(true);
    try {
      const id = await joinTeam(code);
      router.replace({ pathname: '/team/[id]', params: { id, name: team.name } });
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Couldn’t join', { tone: 'warn' });
    } finally {
      setJoining(false);
    }
  };

  return (
    <SheetScreen gap={22} contentStyle={{ paddingTop: insets.top + 14 }}>
      <PageHeader close title="Team invite" />
      <View style={styles.hero}>
        {team ? <Monogram text={team.name} size={72} /> : <TentTile size={72} />}
        <T variant="serifTitle" align="center">
          {!user ? 'You’re invited to a team' : team === undefined ? 'Opening invite…' : team ? team.name : 'This link has expired'}
        </T>
        <T variant="callout" tone="secondary" align="center" style={{ maxWidth: 300 }}>
          {!user
            ? 'Sign in to see the team and join. It takes a few seconds.'
            : team
              ? `${team.members} ${team.members === 1 ? 'person' : 'people'} sharing meeting notes and talking them through, with agents you can call into the chat.`
              : team === null
                ? 'Ask whoever sent it for a new link.'
                : ''}
        </T>
      </View>
      {!user ? (
        <Button label="Sign in to join" onPress={() => router.push('/sign-in')} />
      ) : team && already ? (
        <Button label={`Open ${team.name}`} onPress={() => router.replace({ pathname: '/team/[id]', params: { id: team.id, name: team.name } })} />
      ) : team ? (
        <Button label={`Join ${team.name}`} loading={joining} onPress={() => void join()} />
      ) : null}
    </SheetScreen>
  );
}

const styles = StyleSheet.create({
  hero: { alignItems: 'center', gap: 12, paddingTop: 12 },
});
