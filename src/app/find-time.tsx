import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';

import { YourSharing } from '@/components/calendar/FindTimeSharing';
import { PersonAvatar } from '@/components/teams/PersonAvatar';
import { Button, Chip, PageHeader, PressableScale, SheetScreen, Skeleton, T } from '@/components/ui';
import { AtSign, Lock } from '@/components/ui/icons';
import { formatTime, relativeDayLabel, toDateKey, todayKey } from '@/lib/time';
import { loadAround, useCalendar, useCalendarsOn } from '@/services/calendar';
import { AHEAD_DAYS, busyOf, busySpans, freeWindows, type TheirTimes } from '@/services/freeBusy';
import { findPeople, people, profilesById, startDm, type Profile } from '@/services/social';
import { useSettings } from '@/state/settings';
import { toast } from '@/state/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { inputType } from '@/theme/tokens';

const LENGTHS = [15, 30, 60];
const lengthLabel = (m: number) => (m < 60 ? `${m} min` : '1 hr');
const clock = (ms: number) => {
  const d = new Date(ms);
  return formatTime(d.getHours() * 60 + d.getMinutes(), { meridiem: true });
};
const ago = (ms: number) => {
  const m = Math.max(0, Math.round((Date.now() - ms) / 60_000));
  if (m < 2) return 'just now';
  if (m < 60) return `${m} minutes ago`;
  const h = Math.round(m / 60);
  if (h < 24) return h === 1 ? 'an hour ago' : `${h} hours ago`;
  const d = Math.round(h / 24);
  return d === 1 ? 'yesterday' : `${d} days ago`;
};

/**
 * Find a time: type someone's @username and see when you're both free to meet.
 * Only when they're busy is shared, never what it is. Tap a window to put it on your calendar.
 */
export default function FindTime() {
  const { u } = useLocalSearchParams<{ u?: string }>();
  const { colors } = useTheme();
  const me = useSettings((s) => s.username);
  const [username, setUsername] = useState(u ?? '');
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<Profile[]>([]);
  const [them, setThem] = useState<TheirTimes | null>(null);
  // Their picture comes with their profile, not their times.
  const their = people((s) => (them ? s.byId[them.id] : undefined));
  const [error, setError] = useState<string | null>(null);
  const [minutes, setMinutes] = useState(30);

  // Their times, when someone is picked.
  useEffect(() => {
    if (!username) return;
    let live = true;
    setThem(null);
    setError(null);
    busyOf(username)
      .then((t) => {
        if (!live) return;
        setThem(t);
        void profilesById([t.id]).catch(() => {});
      })
      .catch((e) => live && setError(e instanceof Error ? e.message : 'Couldn’t look up their times.'));
    return () => {
      live = false;
    };
  }, [username]);

  // Your side: the calendar loaded from today.
  const calendarOn = useCalendarsOn();
  const byDay = useCalendar((s) => s.byDay);
  useEffect(() => {
    void loadAround(todayKey());
  }, []);

  useEffect(() => {
    if (username) return;
    const t = setTimeout(() => void findPeople(query).then((p) => setFound(p.filter((x) => x.username !== me))).catch(() => setFound([])), 250);
    return () => clearTimeout(t);
  }, [query, me, username]);

  const days = useMemo(() => {
    if (!them?.shared) return [];
    const now = Date.now();
    const mine = busySpans(Object.values(byDay).flat(), now, now + AHEAD_DAYS * 86_400_000);
    return freeWindows({ mine, theirs: them.busy, theirTz: them.tz, minutes, days: 7, now });
  }, [them, byDay, minutes]);

  const who = them ? them.name.split(' ')[0] || `@${them.username}` : '';

  const book = (start: number) =>
    router.push({ pathname: '/event', params: { at: String(start), minutes: String(minutes), title: `Meet with ${them?.name || `@${them?.username}`}` } });

  const message = async () => {
    if (!them) return;
    try {
      const id = await startDm({ id: them.id, username: them.username, name: them.name });
      router.replace({ pathname: '/dm/[id]', params: { id, name: them.name || `@${them.username}` } });
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Couldn’t open the chat', { tone: 'warn' });
    }
  };

  return (
    <SheetScreen gap={18}>
      <PageHeader close title="Find a time" />

      {!username ? (
        <>
          <View style={[styles.field, { backgroundColor: colors.surface }]}>
            <AtSign size={17} color={colors.textTertiary} strokeWidth={1.8} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder="username"
              placeholderTextColor={colors.textTertiary}
              autoFocus
              autoCapitalize="none"
              autoCorrect={false}
              style={[inputType.body, styles.input, { color: colors.text }]}
            />
          </View>
          {found.length ? (
            <View style={{ gap: 2 }}>
              {found.map((p, i) => (
                <Animated.View key={p.id} entering={FadeIn.duration(160).delay(i * 20)}>
                  <PressableScale scaleTo={0.99} onPress={() => setUsername(p.username)} style={styles.person}>
                    <PersonAvatar person={p} size={42} />
                    <View style={{ flex: 1 }}>
                      <T variant="body" weight="600" numberOfLines={1}>
                        {p.name || `@${p.username}`}
                      </T>
                      <T variant="footnote" tone="tertiary">
                        @{p.username}
                      </T>
                    </View>
                  </PressableScale>
                </Animated.View>
              ))}
            </View>
          ) : (
            <T variant="footnote" tone="tertiary" style={styles.hint}>
              {query.trim().length >= 2 ? 'No one by that username yet.' : 'Type their @username. You’ll see when you’re both free, never what they’re doing.'}
            </T>
          )}
          <YourSharing />
        </>
      ) : (
        <>
          <View style={styles.person}>
            <PersonAvatar person={their ?? them} name={username} size={42} />
            <View style={{ flex: 1 }}>
              <T variant="body" weight="600" numberOfLines={1}>
                {them?.name || `@${them?.username ?? username}`}
              </T>
              <T variant="footnote" tone="tertiary">
                @{them?.username ?? username}
              </T>
            </View>
            {!u ? <Chip size="sm" label="Change" onPress={() => { setUsername(''); setThem(null); setError(null); }} /> : null}
          </View>

          {error ? (
            <T variant="callout" tone="secondary">
              {error}
            </T>
          ) : !them ? (
            <View style={{ gap: 10 }}>
              <Skeleton height={20} width="40%" />
              <Skeleton height={44} />
              <Skeleton height={20} width="35%" />
              <Skeleton height={44} />
            </View>
          ) : !them.shared ? (
            <Animated.View entering={FadeIn.duration(200)} style={[styles.card, { backgroundColor: colors.surface }]}>
              <Lock size={20} color={colors.textSecondary} strokeWidth={1.8} />
              <T variant="body" weight="600">
                {who} isn’t sharing free times with you
              </T>
              <T variant="footnote" tone="secondary">
                They can turn on Find a time in Settings. Ask them in a message, or suggest a time there.
              </T>
              <Button label={`Message ${who}`} size="md" variant="secondary" onPress={() => void message()} />
            </Animated.View>
          ) : (
            <Animated.View entering={FadeIn.duration(220)} style={{ gap: 18 }}>
              <View style={styles.lengths}>
                {LENGTHS.map((m) => (
                  <Chip key={m} size="sm" label={lengthLabel(m)} selected={m === minutes} onPress={() => setMinutes(m)} />
                ))}
              </View>

              {days.every((d) => !d.windows.length) ? (
                <T variant="callout" tone="secondary">
                  No time that works for both of you in the next week. Try a shorter meeting, or message {who}.
                </T>
              ) : (
                days.map((d, i) =>
                  d.windows.length ? (
                    <Animated.View key={d.start} entering={FadeIn.duration(180).delay(Math.min(i, 5) * 30)} style={{ gap: 8 }}>
                      <T variant="footnote" weight="600" tone="secondary">
                        {relativeDayLabel(toDateKey(new Date(d.start)))}
                      </T>
                      <View style={styles.windows}>
                        {d.windows.map(([s, e]) => (
                          <PressableScale
                            key={s}
                            haptic="tick"
                            scaleTo={0.97}
                            onPress={() => book(s)}
                            accessibilityLabel={`Free ${clock(s)} to ${clock(e)}. Add a meeting at ${clock(s)}`}
                            style={[styles.window, { backgroundColor: colors.surface, borderColor: colors.border }]}
                          >
                            <T variant="callout" weight="500">
                              {clock(s)} – {clock(e)}
                            </T>
                          </PressableScale>
                        ))}
                      </View>
                    </Animated.View>
                  ) : null,
                )
              )}

              <View style={{ gap: 4 }}>
                <T variant="caption" tone="tertiary">
                  Weekdays, 9 to 6 for both of you. Tap a time to add it to your calendar.
                </T>
                <T variant="caption" tone="tertiary">
                  {who}’s calendar as of {ago(them.updatedAt)}. You only see when they’re busy, never what it is.
                </T>
                {!calendarOn ? (
                  <T variant="caption" tone="tertiary">
                    Connect your calendar in Settings so your side is checked too.
                  </T>
                ) : null}
              </View>
            </Animated.View>
          )}
        </>
      )}
    </SheetScreen>
  );
}

const styles = StyleSheet.create({
  // One height for every @username box (as on Add people), text centred beside the @.
  field: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 52, borderRadius: 14, paddingHorizontal: 16 },
  input: { flex: 1, height: '100%', paddingVertical: 0 },
  hint: { paddingHorizontal: 16 },
  person: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 },
  card: { gap: 8, borderRadius: 18, padding: 18 },
  lengths: { flexDirection: 'row', gap: 8 },
  windows: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  window: { borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 14, paddingVertical: 10 },
});
