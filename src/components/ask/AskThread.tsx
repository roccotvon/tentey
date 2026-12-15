import { router } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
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
import { ArrowUp, CalendarDays, ChevronDown, ChevronLeft, FileText, Paperclip, X } from '@/components/ui/icons';
import type { AddedEvent, ChatMessage, Note } from '@/domain/types';
import { sendQuestion, setAskScope, useAskScope } from '@/features/ask/ask';

import { ChangedCard, EmailCard, MadeNotes, SkillCard } from './ActionCards';
import { menu } from '@/lib/dialog';
import { deleteEvent } from '@/services/calendar';
import { loadTeams, useTeams } from '@/services/social';
import { useChat, useNotes } from '@/state/notes';
import { toast, useUI } from '@/state/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { inputType } from '@/theme/tokens';

/** Short starters above the typing bar while the chat is empty: the label, and what gets asked. */
const SUGGESTIONS: [string, string][] = [
  ['What did I miss?', 'What did I miss today?'],
  ['My action items', 'What do I owe people?'],
  ['Recap my week', 'Recap my week'],
];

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
    <Animated.View entering={FadeIn.duration(200)} style={[styles.theirs, styles.typing, { backgroundColor: colors.surface }]}>
      {[0, 1, 2].map((i) => (
        <Dot key={i} delay={i * 160} color={colors.textTertiary} />
      ))}
    </Animated.View>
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

const when = (ms: number) =>
  new Date(ms).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/** An event Ask put on the calendar, under its reply: what, when, where it went, and Undo. */
function EventCard({ messageId, index, e }: { messageId: string; index: number; e: AddedEvent }) {
  const { colors } = useTheme();
  const [busy, setBusy] = useState(false);
  const mark = (patch: Partial<AddedEvent>) => {
    const m = useChat.getState().messages.find((x) => x.id === messageId);
    if (m?.events) useChat.getState().update(messageId, { events: m.events.map((x, i) => (i === index ? { ...x, ...patch } : x)) });
  };
  const undo = async () => {
    if (!e.id) return;
    setBusy(true);
    try {
      await deleteEvent(e.id);
      mark({ removed: true });
      toast('Removed from your calendar');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Couldn’t remove it', { tone: 'warn' });
    } finally {
      setBusy(false);
    }
  };
  const status = e.removed ? 'Removed' : e.id ? (e.calendar ? `Added to ${e.calendar}` : 'Added to your calendar') : 'Not added. Connect a calendar first.';
  return (
    <View style={[styles.event, { backgroundColor: colors.bg, borderColor: colors.border, opacity: e.removed ? 0.55 : 1 }]}>
      <CalendarDays size={16} color={colors.text} strokeWidth={1.8} />
      <View style={{ flex: 1, gap: 1 }}>
        <T variant="subhead" weight="600" numberOfLines={1} style={e.removed ? { textDecorationLine: 'line-through' } : undefined}>
          {e.title}
        </T>
        <T variant="caption" tone="secondary" numberOfLines={1}>
          {when(e.start)}
          {e.location ? `  ·  ${e.location}` : ''}
        </T>
        <T variant="caption" tone="tertiary" numberOfLines={1}>
          {status}
        </T>
      </View>
      {e.id && !e.removed ? (
        <PressableScale haptic="tick" disabled={busy} onPress={() => void undo()} hitSlop={8} accessibilityLabel={`Undo adding ${e.title}`}>
          <T variant="subhead" weight="600" tone="secondary">
            Undo
          </T>
        </PressableScale>
      ) : !e.id ? (
        <PressableScale haptic="tick" onPress={() => router.push('/schedule')} hitSlop={8} accessibilityLabel="Connect a calendar">
          <T variant="subhead" weight="600">
            Connect
          </T>
        </PressableScale>
      ) : null}
    </View>
  );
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

function Bubble({ m, first, last, fresh }: { m: ChatMessage; first: boolean; last: boolean; fresh: boolean }) {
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
    <Animated.View entering={fresh ? FadeIn.duration(200) : undefined} style={{ alignItems: mine ? 'flex-end' : 'flex-start', gap: 4 }}>
      {shared ? <NoteChip note={shared} /> : null}
      {m.text ? (
        <View style={[mine ? styles.mine : styles.reply, mine ? corner : null, { backgroundColor: mine ? colors.surface2 : 'transparent' }]}>
          {mine ? (
            <T variant="body" selectable>
              {m.text}
            </T>
          ) : (
            <ReplyText text={m.text} failed={m.failed} />
          )}
        </View>
      ) : null}
      {m.events?.length ? (
        <View style={styles.events}>
          {m.events.map((e, i) => (
            <EventCard key={`${e.title}-${e.start}`} messageId={m.id} index={i} e={e} />
          ))}
        </View>
      ) : null}
      {m.changed?.length || m.email || m.made?.length || m.skill ? (
        <View style={styles.events}>
          {m.changed?.length ? <ChangedCard messageId={m.id} items={m.changed} /> : null}
          {m.made?.length ? <MadeNotes items={m.made} /> : null}
          {m.email ? <EmailCard messageId={m.id} e={m.email} /> : null}
          {m.skill ? <SkillCard s={m.skill} /> : null}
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
export function AskThread({ stack = false }: { stack?: boolean } = {}) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const messages = useChat((s) => s.messages);
  const attached = useUI((s) => s.attached);
  const attach = useUI((s) => s.attach);
  const attachedNote = useNotes((s) => (attached ? s.notes.find((n) => n.id === attached) : undefined));
  const [text, setText] = useState('');
  const scroll = useRef<ScrollViewInstance>(null);
  const waiting = messages.some((m) => m.pending);
  const scope = useAskScope((s) => s.teamName);
  const all = useTeams((s) => s.teams);
  const teams = useMemo(() => all.filter((t) => t.kind !== 'dm'), [all]);

  // The composer rides the keyboard frame by frame: above the tab bar when it's down, on the keyboard when it's up.
  const kb = useReanimatedKeyboardAnimation();
  // Opened from Chats it's its own screen (no tab bar under it); as a tab it sits above the bar.
  const rest = stack ? insets.bottom + 8 : tabBarSpace(insets.bottom) + 10;
  const lift = useAnimatedStyle(() => ({ paddingBottom: rest + (8 - rest) * kb.progress.value + Math.max(0, -kb.height.value) }));

  useEffect(() => {
    void loadTeams().catch(() => {});
  }, []);
  const pickScope = () =>
    menu(
      [{ label: 'Just you', onPress: () => setAskScope(null) }, ...teams.map((t) => ({ label: t.name, onPress: () => setAskScope({ id: t.id, name: t.name }) }))],
      'Ask about',
    );

  // Follow the conversation: whenever the content grows (a new text, the dots, a reply landing),
  // scroll once it has been laid out, so it never stops short. Opening the chat jumps straight there.
  const opened = useRef(Date.now());
  const settled = useRef(false);
  const follow = () => {
    scroll.current?.scrollToEnd({ animated: settled.current });
    settled.current = true;
  };

  const send = (question = text) => {
    if ((!question.trim() && !attached) || waiting) return;
    setText('');
    const noteId = attached ?? undefined;
    attach(null);
    void sendQuestion(question, { noteId });
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      {/* One ongoing chat with Tentey. The header is its one mark; tap it to choose whose notes it answers from. */}
      <View style={[styles.top, { paddingTop: insets.top + 4, borderBottomColor: colors.border }]}>
        {stack ? (
          <View style={styles.back}>
            <IconButton icon={ChevronLeft} label="Back" onPress={() => router.back()} />
          </View>
        ) : null}
        <PressableScale haptic="tick" onPress={pickScope} disabled={!teams.length} style={styles.who} accessibilityLabel={`Tentey, asking about ${scope ?? 'just you'}. Change`}>
          <TentTile size={30} />
          <View style={styles.scope}>
            <T variant="caption" weight="600">
              Tentey
            </T>
            {teams.length ? (
              <>
                <T variant="caption" tone="tertiary" numberOfLines={1} style={{ maxWidth: 170 }}>
                  {`  ·  ${scope ?? 'Just you'}`}
                </T>
                <ChevronDown size={11} color={colors.textTertiary} strokeWidth={2} />
              </>
            ) : null}
          </View>
        </PressableScale>
      </View>

      <View style={{ flex: 1 }}>
        <ScrollView
          ref={scroll}
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingHorizontal: 14, paddingVertical: 16, gap: 3, flexGrow: 1, justifyContent: 'flex-end' }}
          onContentSizeChange={follow}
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
                  <Bubble m={m} first={first} last={last} fresh={m.at >= opened.current} />
                </View>
              );
            })
          ) : (
            <Animated.View entering={FadeIn.duration(200)} style={[styles.theirs, { backgroundColor: colors.surface, borderBottomLeftRadius: 6 }]}>
              <T variant="body">{scope ? `Ask me anything about ${scope}’s meetings and notes.` : 'Ask me anything about your meetings, notes or calendar.'}</T>
            </Animated.View>
          )}
        </ScrollView>
        <EdgeFade edge="top" color={colors.bg} size={14} />
        <EdgeFade edge="bottom" color={colors.bg} size={14} />
      </View>

      <Animated.View style={[styles.composer, lift]}>
        {!messages.length && !attachedNote ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.suggestions}>
            {SUGGESTIONS.map(([label, q]) => (
              <PressableScale key={label} haptic="tap" onPress={() => send(q)} style={[styles.suggestion, { borderColor: colors.borderStrong }]}>
                <T variant="footnote" weight="500">
                  {label}
                </T>
              </PressableScale>
            ))}
          </ScrollView>
        ) : null}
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
          <IconButton icon={Paperclip} label="Attach a note" size={40} variant="plain" style={styles.side} onPress={() => router.push({ pathname: '/team/pick', params: { to: 'ask' } })} />
          <View style={[styles.field, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <TextInput
              value={text}
              onChangeText={setText}
              placeholder={attachedNote ? 'Add a message, or just send' : 'Text Tentey'}
              placeholderTextColor={colors.textTertiary}
              multiline
              style={[inputType.body, styles.input, { color: colors.text }]}
            />
            <IconButton icon={ArrowUp} label="Send" variant="accent" size={32} disabled={(!text.trim() && !attached) || waiting} onPress={() => send()} style={styles.send} />
          </View>
        </View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  top: { alignItems: 'center', paddingBottom: 6 },
  back: { position: 'absolute', left: 12, bottom: 4 },
  who: { alignItems: 'center', gap: 4 },
  scope: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  suggestions: { gap: 8, paddingHorizontal: 4, paddingBottom: 2 },
  suggestion: { height: 32, paddingHorizontal: 13, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, justifyContent: 'center' },
  mine: { maxWidth: '80%', borderRadius: 20, paddingHorizontal: 14, paddingVertical: 9 },
  theirs: { maxWidth: '86%', borderRadius: 20, paddingHorizontal: 14, paddingVertical: 10 },
  // Tentey's replies sit on the page, like a document, not in a bubble.
  reply: { maxWidth: '94%', paddingHorizontal: 4, paddingVertical: 4 },
  typing: { flexDirection: 'row', gap: 5, paddingVertical: 14, alignSelf: 'flex-start', borderBottomLeftRadius: 6 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  bulletRow: { flexDirection: 'row', gap: 8 },
  bulletMark: { width: 10 },
  noteChip: { width: 250, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  noteChipBanner: { height: 44 },
  noteChipBody: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12 },
  cites: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4, maxWidth: '90%' },
  events: { gap: 6, marginTop: 2, width: '86%' },
  event: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth },
  cite: { flexDirection: 'row', alignItems: 'center', gap: 5, height: 28, paddingHorizontal: 10, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth },
  composer: { paddingHorizontal: 8, paddingTop: 6, gap: 6 },
  attached: { flexDirection: 'row', alignItems: 'center', gap: 10, marginLeft: 46, marginRight: 4, paddingLeft: 10, borderRadius: 14 },
  row: { flexDirection: 'row', alignItems: 'flex-end', gap: 4 },
  // One line: a 44 pt pill with the text and both buttons on its centre line. Taller text grows
  // upward and the buttons stay at the bottom, like Messages.
  field: { flex: 1, flexDirection: 'row', alignItems: 'flex-end', gap: 8, minHeight: 44, borderRadius: 22, borderWidth: StyleSheet.hairlineWidth, paddingLeft: 16, paddingRight: 6 },
  input: { flex: 1, maxHeight: 140, paddingTop: 11, paddingBottom: 11 },
  send: { marginBottom: 6 },
  side: { marginBottom: 2 },
});
