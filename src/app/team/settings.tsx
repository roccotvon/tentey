import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';

import { shareInvite } from '@/components/teams/invite';
import { Monogram } from '@/components/teams/Monogram';
import { TeamAvatar } from '@/components/teams/TeamAvatar';
import { Button, Group, PageHeader, PressableScale, Row, SheetScreen, T } from '@/components/ui';
import { ImagePlus, Link, LogOut, Sparkles, Trash2, UserPlus } from '@/components/ui/icons';
import { pickTeamPhoto } from '@/lib/teamPhoto';
import { showMenu } from '@/lib/menu';
import { useAuth } from '@/services/auth';
import { deleteTeam, leaveTeam, removeMember, renameTeam, resetInviteLink, setTeamPhoto, teamMembers, useTeams, type Profile } from '@/services/social';
import { toast } from '@/state/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { inputType } from '@/theme/tokens';
import { alert } from '@/lib/dialog';

type Member = Profile & { role: string };

/** Team settings: its name, who's in it, and leaving or deleting it. */
export default function TeamSettings() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { colors } = useTheme();
  const { user } = useAuth();
  const team = useTeams((s) => s.teams.find((t) => t.id === id));
  const owner = team?.role === 'owner';
  const [name, setName] = useState(team?.name ?? '');
  const [members, setMembers] = useState<Member[] | null>(null);

  const load = useCallback(() => {
    if (id) void teamMembers(id).then(setMembers).catch(() => setMembers([]));
  }, [id]);
  useEffect(load, [load]);

  const saveName = async () => {
    if (!id || !name.trim() || name.trim() === team?.name) return;
    try {
      await renameTeam(id, name);
      toast('Team renamed', { tone: 'done' });
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Couldn’t rename', { tone: 'warn' });
    }
  };

  const manage = (m: Member) => {
    if (!owner || m.id === user?.id || !id) return;
    showMenu(
      [
        {
          label: 'Remove from team',
          destructive: true,
          onPress: () => void removeMember(id, m.id).then(load, (e) => toast(e instanceof Error ? e.message : 'Couldn’t remove them', { tone: 'warn' })),
        },
      ],
      m.name || `@${m.username}`,
    );
  };

  const leave = () =>
    alert('Leave this team?', 'You’ll stop seeing its thread and the notes shared in it.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Leave', style: 'destructive', onPress: () => void leaveTeam(id).then(() => router.dismissTo('/teams')) },
    ]);

  const changePhoto = async (photo?: string | null) => {
    if (!id) return;
    try {
      const next = photo === undefined ? await pickTeamPhoto() : photo;
      if (next === null && photo === undefined) return;
      await setTeamPhoto(id, next);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Couldn’t change the picture', { tone: 'warn' });
    }
  };
  const photoMenu = () =>
    team?.photo
      ? showMenu(
          [
            { label: 'Choose a new picture', onPress: () => void changePhoto() },
            { label: 'Remove picture', destructive: true, onPress: () => void changePhoto(null) },
          ],
          'Team picture',
        )
      : void changePhoto();

  const remove = () =>
    alert('Delete this team?', 'The thread and every note shared in it are deleted for everyone. Your own notes stay in your notes.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => void deleteTeam(id).then(() => router.dismissTo('/teams')) },
    ]);

  return (
    <SheetScreen gap={24}>
      <PageHeader close title="Team settings" />

      <View style={styles.hero}>
        <PressableScale haptic="tick" disabled={!owner} onPress={photoMenu} accessibilityLabel={owner ? 'Change the team picture' : undefined}>
          <TeamAvatar name={team?.name ?? 'Team'} photo={team?.photo} size={72} />
          {owner ? (
            <View style={[styles.photoBadge, { backgroundColor: colors.accent, borderColor: colors.bg }]}>
              <ImagePlus size={13} color={colors.onAccent} strokeWidth={2.2} />
            </View>
          ) : null}
        </PressableScale>
        <T variant="caption" tone="tertiary">
          {owner ? 'You run this team' : 'You’re a member'}
          {members ? ` · ${members.length} ${members.length === 1 ? 'person' : 'people'}` : ''}
        </T>
      </View>

      <View style={{ gap: 8 }}>
        <T variant="footnote" tone="secondary" weight="500">
          Name
        </T>
        {owner ? (
          <View style={styles.nameRow}>
            <TextInput
              value={name}
              onChangeText={setName}
              onSubmitEditing={() => void saveName()}
              maxLength={60}
              returnKeyType="done"
              style={[inputType.body, styles.input, { color: colors.text, backgroundColor: colors.surface }]}
            />
            {name.trim() && name.trim() !== team?.name ? <Button label="Save" size="sm" onPress={() => void saveName()} /> : null}
          </View>
        ) : (
          <T variant="headline">{team?.name}</T>
        )}
      </View>

      <Group title="People" footer={owner ? 'Tap someone to remove them. People join when you add their @username.' : 'Only the person who runs the team can add or remove people.'} index={1}>
        {(members ?? []).map((m, i) => (
          <PressableScale
            key={m.id}
            scaleTo={0.99}
            disabled={!owner || m.id === user?.id}
            onPress={() => manage(m)}
            style={[styles.person, { borderBottomColor: colors.border }, (i < (members?.length ?? 0) - 1 || owner) && styles.divider]}
          >
            <Monogram text={m.name || m.username} size={34} />
            <View style={{ flex: 1 }}>
              <T variant="body" numberOfLines={1}>
                {m.name || `@${m.username}`}
                {m.id === user?.id ? ' (you)' : ''}
              </T>
              <T variant="caption" tone="tertiary">
                @{m.username}
              </T>
            </View>
            {m.role === 'owner' ? (
              <View style={[styles.badge, { backgroundColor: colors.surface2 }]}>
                <T variant="caption" weight="600">
                  Owner
                </T>
              </View>
            ) : null}
          </PressableScale>
        ))}
        {owner ? <Row icon={UserPlus} label="Add by @username" onPress={() => router.push({ pathname: '/team/add', params: { id } })} last /> : null}
      </Group>

      <Group title="Agents" footer="Skills your team calls with @ in chat, or uses on notes. Make your own in three questions." index={2}>
        <Row icon={Sparkles} label="Skills" onPress={() => router.push({ pathname: '/team/skills', params: { id } })} last />
      </Group>

      <Group title="Invite link" footer={owner ? 'Anyone with the link can join. Reset it to turn the old one off.' : 'Anyone with the link can join.'} index={3}>
        <Row icon={Link} label="Share invite link" onPress={() => id && void shareInvite(id, team?.name ?? 'the team')} last={!owner} />
        {owner ? (
          <Row
            label="Reset link"
            onPress={() =>
              id &&
              void resetInviteLink(id)
                .then(() => toast('Old link turned off'))
                .catch((e: unknown) => toast(e instanceof Error ? e.message : 'Couldn’t reset', { tone: 'warn' }))
            }
            last
          />
        ) : null}
      </Group>

      <Group index={4}>
        {owner ? <Row icon={Trash2} label="Delete team" onPress={remove} last /> : <Row icon={LogOut} label="Leave team" onPress={leave} last />}
      </Group>
    </SheetScreen>
  );
}

const styles = StyleSheet.create({
  hero: { alignItems: 'center', gap: 10, paddingTop: 4 },
  photoBadge: { position: 'absolute', right: -4, bottom: -4, width: 26, height: 26, borderRadius: 13, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  input: { flex: 1, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12 },
  person: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 },
  divider: { borderBottomWidth: StyleSheet.hairlineWidth },
  badge: { borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3 },
});
