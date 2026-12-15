import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, TextInput, View, type ScrollViewInstance } from 'react-native';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import Animated, { FadeIn, useAnimatedStyle, useSharedValue, withDelay, withRepeat, withSequence, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { TentTile } from '@/components/brand/TentMark';
import { tabBarSpace } from '@/components/navigation/TabBar';
import { NoteBanner } from '@/components/notes/Banner';
import { KindIcon } from '@/components/notes/KindIcon';
import { Rich } from '@/components/notes/Rich';
import { EdgeFade, IconButton, PressableScale, T } from '@/components/ui';
import { ArrowUp, ChevronDown, FileText, Paperclip, RotateCcw, X } from '@/components/ui/icons';
import type { ChatMessage, Note } from '@/domain/types';
import { sendQuestion, setAskScope, useAskScope } from '@/features/ask/ask';
import { menu } from '@/lib/dialog';
import { loadTeams, useTeams } from '@/services/social';
import { useChat, useNotes } from '@/state/notes';
import { useUI } from '@/state/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { space, type as typeScale } from '@/theme/tokens';

const SUGGESTIONS = ['What did I miss today?', 'What do I owe people?', 'What did we decide in my last meeting?', 'What’s next on my calendar?', 'Recap my week'];

const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const dayStamp = (t: number) => {
  const d = new Date(t);
  const same = d.toDateString() === new Date().toDateString();
  return same ? `Today ${clock(t)}` : `${d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })} ${clock(t)}`;
};

/** Three dots that rise in turn while Tentey writes back, like a texting app. */
function TypingDots() {
  const { colors } = useTheme();
  return (
    <View style={[styles.theirs, styles.typing, { backgroundColor: colors.surface }]}>
      {[0, 1, 2].map((i) => (
        <Dot key={i} delay={i * 160} color={colors.textTertiary} />
      ))}
    </View>
  );
}

function Dot({ delay, color }: { delay: number; color: string }) {
  const v = useSharedValue(0);
  useEffect(() => {
    v.value = withDelay(delay, withRepeat(withSequence(withTiming(1, { duration: 320 }), withTiming(0, { duration: 320 }), withTiming(0, { duration: 260 })), -1));
  }, [delay, v]);
  const style = useAnimatedStyle(() => ({ opacity: 0.4 + v.value * 0.6, transform: [{ translateY: -v.value * 3 }] }));
  return <Animated.View style={[styles.dot, { backgroundColor: color }, style]} />;
}

/** A note inside a text: its banner, kind and title. Tap to open it. */
function NoteChip({ note }: { note: Note }) {
  const { colors } = useTheme();
  return (
    <PressableScale
      haptic="tick"
      onPress={() => router.push({ pathname: '/note/[id]', params: { id: note.id } })}
      style={[styles.noteChip, { backgroundColor: colors.bg, borderColor: colors.border }]}
      accessibilityLabel={`Open note ${note.title}`}
    >
      {note.banner ? <NoteBanner banner={note.banner} style={styles.noteChipBanner} /> : null}
      <View style={styles.noteChipBody}>
        <KindIcon note={note} size={24} />
        <View style={{ flex: 1 }}>
          <T variant="subhead" weight="600" numberOfLines={2}>
            {note.title || 'Untitled'}
          </T>
          <T variant="caption" tone="tertiary">
            {new Date(note.startedAt).toLocaleDateString([], { month: 'short', day: 'numeric' })} · Note
          </T>
        </View>
      </View>
    </PressableScale>
  );
}

/** Tentey's reply: short lines, dash lines drawn as bullets, **bold** words bold. */
function ReplyText({ text, failed }: { text: string; failed?: boolean }) {
  const lines = text.split('\n').filter((l, i, all) => l.trim() || (i > 0 && all[i - 1].trim()));
  const tone = failed ? 'danger' : 'primary';
  return (
    <View style={{ gap: 4 }}>
      {lines.map((l, i) => {
        if (!l.trim()) return <View key={i} style={{ height: 4 }} />;
        if (/^\s*[-•]\s+/.test(l)) {
          return (
            <View key={i} style={styles.bulletRow}>
              <T variant="body" tone="secondary" style={styles.bulletMark}>
                •
              </T>
              <Rich text={l.replace(/^\s*[-•]\s+/, '')} variant="body" tone={tone} style={{ flex: 1 }} selectable />
            </View>
          );
        }
        return <Rich key={i} text={l} variant="body" tone={tone} selectable />;
      })}
    </View>
  );
}

function Bubble({ m, first, last }: { m: ChatMessage; first: boolean; last: boolean }) {
  const { colors } = useTheme();
  const notes = useNotes((s) => s.notes);
  const mine = m.role === 'user';
  const shared = m.noteId ? notes.find((n) => n.id === m.noteId) : undefined;
  const cited = (m.cites ?? []).map((id) => notes.find((n) => n.id === id)).filter((n): n is Note => n !== undefined);
  if (m.pending) return <TypingDots />;
  // Texts in a run share a straight edge; the last one gets the tail corner.
  const corner = mine
    ? { borderTopRightRadius: first ? 20 : 6, borderBottomRightRadius: last ? 6 : 20 }
    : { borderTopLeftRadius: first ? 20 : 6, borderBottomLeftRadius: last ? 6 : 20 };
  return (
    <Animated.View entering={FadeIn.duration(180)} style={{ alignItems: mine ? 'flex-end' : 'flex-start', gap: 4 }}>
      {shared ? <NoteChip note={shared} /> : null}
      {m.text ? (
        <View style={[mine ? styles.mine : styles.theirs, corner, { backgroundColor: mine ? colors.text : colors.surface }]}>
          {mine ? (
            <T variant="body" style={{ color: colors.bg }} selectable>
              {m.text}
            </T>
          ) : (
            <ReplyText text={m.text} failed={m.failed} />
          )}
        </View>
      ) : null}
      {cited.length ? (
        <View style={styles.cites}>
          {cited.map((n) => (
            <PressableScale key={n.id} haptic="tick" onPress={() => router.push({ pathname: '/note/[id]', params: { id: n.id } })} style={[styles.cite, { borderColor: colors.borderStrong }]}>
              <FileText size={12} color={colors.textSecondary} strokeWidth={1.8} />
              <T variant="caption" tone="secondary" numberOfLines={1} style={{ maxWidth: 220 }}>
                {n.title}
              </T>
            </PressableScale>
          ))}
        </View>
      ) : null}
    </Animated.View>
  );
}

/**
 * Ask: a text thread with Tentey about your day. It's a tab; other screens start a question with
 * `sendQuestion` or attach a note with `useUI.attach` and then switch here.
 */
export function AskThread() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const messages = useChat((s) => s.messages);
  const clear = useChat((s) => s.clear);
  const attached = useUI((s) => s.attached);
  const attach = useUI((s) => s.attach);
  const attachedNote = useNotes((s) => (attached ? s.notes.find((n) => n.id === attached) : undefined));
  const [text, setText] = useState('');
  const scroll = useRef<ScrollViewInstance>(null);
  const waiting = messages.some((m) => m.pending);
  const scope = useAskScope((s) => s.teamName);
  const teams = useTeams((s) => s.teams);

  // The composer rides the keyboard frame by frame: above the tab bar when it's down, on the keyboard when it's up.
  const kb = useReanimatedKeyboardAnimation();
  const rest = tabBarSpace(insets.bottom) + 10;
  const lift = useAnimatedStyle(() => ({ paddingBottom: rest + (8 - rest) * kb.progress.value + Math.max(0, -kb.height.value) }));

  useEffect(() => {
    void loadTeams().catch(() => {});
  }, []);
  const pickScope = () =>
    menu(
      [{ label: 'Just you', onPress: () => setAskScope(null) }, ...teams.map((t) => ({ label: t.name, onPress: () => setAskScope({ id: t.id, name: t.name }) }))],
      'Ask about',
    );

  useEffect(() => {
    const t = setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 60);
    return () => clearTimeout(t);
  }, [messages.length, waiting]);

  const send = (question = text) => {
    if ((!question.trim() && !attached) || waiting) return;
    setText('');
    const noteId = attached ?? undefined;
    attach(null);
    void sendQuestion(question, { noteId });
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <View style={[styles.top, { paddingTop: insets.top + 4, borderBottomColor: colors.border }]}>
        <View style={{ width: 40 }} />
        {/* The one Tentey mark on this screen; tap to choose whose notes it answers from. */}
        <PressableScale haptic="tick" onPress={pickScope} disabled={!teams.length} style={styles.who} accessibilityLabel={`Asking about ${scope ?? 'just you'}. Change`}>
          <TentTile size={26} />
          <View>
            <T variant="subhead" weight="600">
              Tentey
            </T>
            {teams.length ? (
              <View style={styles.scope}>
                <T variant="caption" tone="secondary" numberOfLines={1} style={{ maxWidth: 160 }}>
                  {scope ?? 'Just you'}
                </T>
                <ChevronDown size={12} color={colors.textSecondary} strokeWidth={2} />
              </View>
            ) : null}
          </View>
        </PressableScale>
        {messages.length ? <IconButton icon={RotateCcw} label="New thread" onPress={clear} /> : <View style={{ width: 40 }} />}
      </View>

      <View style={{ flex: 1 }}>
        <ScrollView
          ref={scroll}
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingHorizontal: 14, paddingVertical: 16, gap: 3, flexGrow: 1, justifyContent: messages.length ? 'flex-end' : 'center' }}
          keyboardDismissMode="interactive"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {messages.length ? (
            messages.map((m, i) => {
              const prev = messages[i - 1];
              const next = messages[i + 1];
              const gap = !prev || m.at - prev.at > 20 * 60_000;
              const first = !prev || prev.role !== m.role || gap;
              const last = !next || next.role !== m.role || next.at - m.at > 20 * 60_000;
              return (
                <View key={m.id} style={{ marginTop: first && prev ? 10 : 0 }}>
                  {gap ? (
                    <T variant="caption" tone="tertiary" align="center" style={{ marginBottom: 10, marginTop: prev ? 8 : 0 }}>
                      {dayStamp(m.at)}
                    </T>
                  ) : null}
                  <Bubble m={m} first={first} last={last} />
                </View>
              );
            })
          ) : (
            <View style={styles.hero}>
              <T variant="serifTitle" align="center">
                {scope ? `Ask about ${scope}` : 'Ask about your meetings'}
              </T>
              <View style={styles.suggestions}>
                {SUGGESTIONS.map((s) => (
                  <PressableScale key={s} haptic="tap" onPress={() => send(s)} style={[styles.suggestion, { backgroundColor: colors.surface }]}>
                    <T variant="subhead">{s}</T>
                  </PressableScale>
                ))}
              </View>
            </View>
          )}
        </ScrollView>
        <EdgeFade edge="bottom" color={colors.bg} size={18} />
      </View>

      <Animated.View style={[styles.composer, lift]}>
        {attachedNote ? (
          <View style={[styles.attached, { backgroundColor: colors.surface }]}>
            <KindIcon note={attachedNote} size={22} />
            <T variant="footnote" weight="600" numberOfLines={1} style={{ flex: 1 }}>
              {attachedNote.title || 'Untitled'}
            </T>
            <IconButton icon={X} label="Remove note" size={28} onPress={() => attach(null)} />
          </View>
        ) : null}
        <View style={styles.row}>
          <IconButton icon={Paperclip} label="Send a note" size={38} onPress={() => router.push({ pathname: '/team/pick', params: { to: 'ask' } })} />
          <View style={[styles.field, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <TextInput
              value={text}
              onChangeText={setText}
              placeholder={attachedNote ? 'Add a message, or just send' : 'Text Tentey'}
              placeholderTextColor={colors.textTertiary}
              multiline
              onSubmitEditing={() => send()}
              submitBehavior="submit"
              returnKeyType="send"
              style={[typeScale.body, { flex: 1, color: colors.text, maxHeight: 140, paddingVertical: 8 }]}
            />
            <IconButton icon={ArrowUp} label="Send" variant="accent" size={32} disabled={(!text.trim() && !attached) || waiting} onPress={() => send()} />
          </View>
        </View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 10, paddingBottom: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  who: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  scope: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  hero: { alignItems: 'center', gap: 8, paddingHorizontal: space.gutter, paddingBottom: 30 },
  suggestions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8, marginTop: 16 },
  suggestion: { height: 38, paddingHorizontal: 14, borderRadius: 19, justifyContent: 'center' },
  mine: { maxWidth: '80%', borderRadius: 20, paddingHorizontal: 14, paddingVertical: 9 },
  theirs: { maxWidth: '86%', borderRadius: 20, paddingHorizontal: 14, paddingVertical: 10 },
  typing: { flexDirection: 'row', gap: 5, paddingVertical: 14, alignSelf: 'flex-start', borderBottomLeftRadius: 6 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  bulletRow: { flexDirection: 'row', gap: 8 },
  bulletMark: { width: 10 },
  noteChip: { width: 250, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  noteChipBanner: { height: 44 },
  noteChipBody: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12 },
  cites: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4, maxWidth: '90%' },
  cite: { flexDirection: 'row', alignItems: 'center', gap: 5, height: 28, paddingHorizontal: 10, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth },
  composer: { paddingHorizontal: 8, paddingTop: 6, gap: 6 },
  attached: { flexDirection: 'row', alignItems: 'center', gap: 10, marginLeft: 46, marginRight: 4, paddingLeft: 10, borderRadius: 14 },
  row: { flexDirection: 'row', alignItems: 'flex-end', gap: 4 },
  field: { flex: 1, flexDirection: 'row', alignItems: 'flex-end', gap: 8, borderRadius: 22, borderWidth: StyleSheet.hairlineWidth, paddingLeft: 14, paddingRight: 4, paddingVertical: 4 },
});
