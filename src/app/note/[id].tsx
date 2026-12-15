import * as Clipboard from 'expo-clipboard';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import Animated, { useAnimatedStyle, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { NoteBanner } from '@/components/notes/Banner';
import { BlockEditor, BlockToolbar, type BlockEditorHandle } from '@/components/notes/BlockEditor';
import { timeOf } from '@/components/notes/NoteCard';
import { PlanRow } from '@/components/notes/PlanRow';
import { Rich } from '@/components/notes/Rich';
import { Rise } from '@/components/notes/Rise';
import { TodoRow } from '@/components/notes/TodoRow';
import { RecordingNow, TypeIn, typingMs, useJustWritten, WritingSkeleton } from '@/components/notes/WritingState';
import { Button, Chip, Collapse, IconButton, PressableScale, SectionLabel, T } from '@/components/ui';
import { CalendarDays, ChevronDown, ChevronLeft, CircleCheck, Ellipsis, FileText, Mail, Plus, Share } from '@/components/ui/icons';
import { noteAsText } from '@/domain/blocks';
import type { Block } from '@/domain/types';
import { deleteNote, readableTranscript, retryNote } from '@/features/listen/pipeline';
import { startFollowUp } from '@/features/followUp/start';
import { addAction, followUpDraft, joinWriteUp, splitWriteUp } from '@/features/listen/writeUp';
import { alert, menu, prompt } from '@/lib/dialog';
import { useMail } from '@/services/mail';
import { cancelTodo, remindTodo } from '@/services/notify';
import { useNotes, useSegments } from '@/state/notes';
import { useSettings } from '@/state/settings';
import { toast, useUI } from '@/state/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space, type as typeScale } from '@/theme/tokens';

function whenLabel(t: number): string {
  const d = new Date(t);
  const today = new Date();
  const y = new Date(today.getTime() - 86_400_000);
  const day =
    d.toDateString() === today.toDateString() ? 'Today' : d.toDateString() === y.toDateString() ? 'Yesterday' : d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
  return `${day} ${timeOf(t)}`;
}

const length = (s: number) => (s >= 3600 ? `${Math.floor(s / 3600)} hr ${Math.round((s % 3600) / 60)} min` : s >= 60 ? `${Math.round(s / 60)} min` : s > 0 ? 'Under a minute' : '');

function people(list: string[]): string {
  if (list.length <= 3) return list.join(', ');
  return `${list.slice(0, 2).join(', ')} and ${list.length - 2} others`;
}

/**
 * A note. Written up from a recording it reads like a finished document: the title and when/who,
 * a short summary, the action items with their owners to tick off, what was decided, the follow-up
 * email ready to send, then the full notes (editable) and the transcript folded away at the bottom.
 * A note you wrote is just the editor. Everything saves as you type.
 */
export default function NoteScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const note = useNotes((s) => s.notes.find((n) => n.id === id));
  const update = useNotes((s) => s.update);
  const setStoreBlocks = useNotes((s) => s.setBlocks);
  const toggleTodo = useNotes((s) => s.toggleTodo);
  const segments = useSegments((s) => (id ? s.byNote[id] : undefined));
  const folders = useSettings((s) => s.folders);
  const me = useSettings((s) => s.name);
  const mailConnected = useMail((st) => Object.keys(st.accounts).length > 0);

  const [title, setTitle] = useState(note?.title ?? '');
  const [blocks, setBlocks] = useState<Block[]>(note?.blocks ?? []);
  const [focused, setFocused] = useState<string | null>(null);
  const [titleFocused, setTitleFocused] = useState(false);
  const [showTranscript, setShowTranscript] = useState(false);
  const [picking, setPicking] = useState(false);
  const editor = useRef<BlockEditorHandle>(null);
  const committed = useRef(note?.blocks);
  const dirty = useRef({ title: false, blocks: false });

  // Tentey finished writing while the page was open: show its version (unless you've started editing).
  useEffect(() => {
    if (!note || note.blocks === committed.current || dirty.current.blocks) return;
    committed.current = note.blocks;
    setBlocks(note.blocks);
  }, [note]);
  useEffect(() => {
    if (note && !dirty.current.title) setTitle(note.title);
  }, [note]);

  // Save a moment after typing stops, and on the way out.
  const save = useCallback(() => {
    if (!id) return;
    if (dirty.current.blocks) {
      committed.current = blocks;
      setStoreBlocks(id, blocks);
      dirty.current.blocks = false;
    }
    if (dirty.current.title) {
      update(id, { title: title.trim(), updatedAt: Date.now() });
      dirty.current.title = false;
    }
  }, [id, blocks, title, setStoreBlocks, update]);
  useEffect(() => {
    const t = setTimeout(save, 500);
    return () => clearTimeout(t);
  }, [save]);
  const saveRef = useRef(save);
  useEffect(() => {
    saveRef.current = save;
  }, [save]);
  useEffect(
    () => () => {
      saveRef.current();
      // A note you started and left empty isn't kept.
      const n = useNotes.getState().notes.find((x) => x.id === id);
      if (n && n.source === 'written' && !n.title.trim() && !n.blocks.some((b) => b.text.trim())) useNotes.getState().remove(n.id);
    },
    [id],
  );

  const structured = note?.source === 'heard';
  const parts = useMemo(() => (structured ? splitWriteUp(blocks) : { decisions: [], actions: [], body: blocks }), [structured, blocks]);
  const chevron = useAnimatedStyle(() => ({ transform: [{ rotate: withTiming(showTranscript ? '180deg' : '0deg', { duration: 200 }) }] }));
  // Watched it finish: the note writes itself in, the summary first, then each part in turn.
  const revealing = useJustWritten(note?.status);

  if (!note) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top + 2, paddingHorizontal: space.gutter, gap: 16 }}>
        <IconButton icon={ChevronLeft} label="Back" onPress={() => router.back()} />
        <View style={{ gap: 6 }}>
          <T variant="serif">Nothing here</T>
          <T variant="callout" tone="secondary">
            Tentey didn’t hear any words in that recording, or the note was deleted.
          </T>
        </View>
      </View>
    );
  }

  const busy = note.status === 'listening' || note.status === 'transcribing' || note.status === 'writing';
  const late = (i: number) => (revealing ? Math.round((note.summary ? typingMs(note.summary) : 0) * 0.7) + i * 160 : 0);
  const ready = note.status === 'ready';
  const transcript = segments ? readableTranscript(segments) : '';
  const editing = focused !== null;
  const current = blocks.find((b) => b.id === focused)?.type;
  const todos = parts.actions.filter((b) => b.type === 'todo');
  const decisions = parts.decisions.filter((b) => b.type !== 'h' && b.text.trim());
  const done = todos.filter((t) => t.done).length;
  const draft = followUpDraft({ ...note, title, blocks }, me);
  const meta = [whenLabel(note.startedAt), note.source === 'heard' ? length(note.seconds) : 'Written by you', note.people.length ? `with ${people(note.people)}` : null]
    .filter(Boolean)
    .join('  ·  ');

  const changeBlocks = (next: Block[]) => {
    dirty.current.blocks = true;
    setBlocks(next);
  };
  const changeBody = (body: Block[]) => changeBlocks(structured ? joinWriteUp({ ...parts, body }) : body);

  const toggle = (b: Block) => {
    changeBlocks(blocks.map((x) => (x.id === b.id ? { ...x, done: !x.done } : x)));
    toggleTodo(note.id, b.id);
    if (!b.done) void cancelTodo(b.id);
    else void remindTodo(note.id, { ...b, done: false });
  };

  /** Edit or remove one line of the action items or decisions. */
  const editLine = (b: Block, kind: string) =>
    menu(
      [
        {
          label: 'Edit',
          onPress: () =>
            void prompt(`Edit ${kind}`, { initial: b.text, confirm: 'Save' }).then((text) => {
              if (text?.trim()) changeBlocks(blocks.map((x) => (x.id === b.id ? { ...x, text: text.trim() } : x)));
            }),
        },
        {
          label: 'Remove',
          destructive: true,
          onPress: () => {
            changeBlocks(blocks.filter((x) => x.id !== b.id));
            if (b.type === 'todo') void cancelTodo(b.id);
          },
        },
      ],
      kind[0].toUpperCase() + kind.slice(1),
    );

  const addTodo = () =>
    void prompt('New action item', { placeholder: 'Sam to send the deck by Friday', confirm: 'Add' }).then((text) => {
      if (text?.trim()) changeBlocks(joinWriteUp(addAction(parts, text)));
    });

  const moveTo = (folder: string | undefined) => {
    update(note.id, { folder, updatedAt: Date.now() });
    setPicking(false);
  };

  const share = () => (save(), router.push({ pathname: '/share/[id]', params: { id: note.id } }));
  const sendFollowUp = (extra: Record<string, string> = {}) => (save(), void startFollowUp(note.id, { subject: draft.subject, body: draft.body, ...extra }));

  const more = () =>
    menu([
      { label: 'Text Tentey about this', onPress: () => (save(), (useUI.getState().attach(note.id), router.push('/tentey'))) },
      { label: 'Use a skill…', onPress: () => (save(), router.push({ pathname: '/skill-run', params: { note: note.id } })) },
      { label: note.banner ? 'Change banner' : 'Add a banner', onPress: () => router.push({ pathname: '/banner/[id]', params: { id: note.id } }) },
      { label: 'Copy as text', onPress: () => void Clipboard.setStringAsync(noteAsText({ ...note, title, blocks })).then(() => toast('Copied')) },
      { label: 'Move to folder', onPress: () => setPicking(true) },
      ...(note.status === 'failed' ? [{ label: 'Try writing it again', onPress: () => void retryNote(note.id) }] : []),
      {
        label: 'Delete note',
        destructive: true,
        onPress: () =>
          alert('Delete this note?', 'It’s deleted from this phone and your account, with its recording and transcript. Copies you shared in a team stay there.', [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Delete', style: 'destructive', onPress: () => (deleteNote(note.id), router.back(), toast('Note deleted')) },
          ]),
      },
    ]);

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={[styles.top, { paddingTop: insets.top + 2 }]}>
        <IconButton icon={ChevronLeft} label="Back" onPress={() => router.back()} />
        <View style={[styles.pill, { backgroundColor: colors.surface2 }]}>
          <PressableScale haptic="tick" onPress={share} accessibilityLabel="Share" style={styles.shareBtn}>
            <Share size={16} color={colors.text} strokeWidth={1.9} />
            <T variant="subhead" weight="600">
              Share
            </T>
          </PressableScale>
          <View style={[styles.pillRule, { backgroundColor: colors.borderStrong }]} />
          <PressableScale haptic="tick" onPress={more} accessibilityLabel="More" style={styles.pillBtn}>
            <Ellipsis size={18} color={colors.text} strokeWidth={1.8} />
          </PressableScale>
        </View>
      </View>

      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingHorizontal: space.gutter, paddingTop: 8, paddingBottom: insets.bottom + 64, gap: 24 }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        showsVerticalScrollIndicator={false}
      >
        {note.banner ? (
          <PressableScale haptic="tick" scaleTo={0.99} onPress={() => router.push({ pathname: '/banner/[id]', params: { id: note.id } })} accessibilityLabel="Change banner">
            <NoteBanner banner={note.banner} style={styles.banner} />
          </PressableScale>
        ) : null}

        <View style={{ gap: 8 }}>
          <TextInput
            value={title}
            onChangeText={(t) => {
              if (t.includes('\n')) {
                editor.current?.focusFirst();
                return;
              }
              dirty.current.title = true;
              setTitle(t);
            }}
            onFocus={() => setTitleFocused(true)}
            onBlur={() => setTitleFocused(false)}
            placeholder="Untitled"
            placeholderTextColor={colors.textTertiary}
            multiline
            // The web preview's text area defaults to two rows; the phone sizes it to the title.
            numberOfLines={Platform.OS === 'web' ? 1 : undefined}
            scrollEnabled={false}
            autoFocus={note.source === 'written' && !note.title && !note.blocks.some((b) => b.text)}
            style={[typeScale.serifTitle, { color: colors.text, padding: 0 }]}
            accessibilityLabel="Title"
          />
          <View style={styles.metaRow}>
            <T variant="footnote" tone="secondary" style={{ flexShrink: 1 }}>
              {meta}
            </T>
            <PressableScale haptic="tick" onPress={() => setPicking(!picking)} style={[styles.folder, { backgroundColor: colors.surface }]} accessibilityLabel={note.folder ? `Folder: ${note.folder}` : 'Add to folder'}>
              <FileText size={12} color={colors.textSecondary} strokeWidth={1.8} />
              <T variant="caption" tone="secondary" numberOfLines={1}>
                {note.folder ?? 'Folder'}
              </T>
            </PressableScale>
          </View>
          <Collapse open={picking}>
            <View style={styles.folders}>
              {folders.map((f) => (
                <Chip key={f} label={f} size="sm" selected={note.folder === f} onPress={() => moveTo(note.folder === f ? undefined : f)} />
              ))}
              <Chip
                label="New folder"
                size="sm"
                onPress={() =>
                  void prompt('New folder', { confirm: 'Add' }).then((name) => {
                    if (!name?.trim()) return;
                    const s = useSettings.getState();
                    if (!s.folders.some((f) => f.toLowerCase() === name.trim().toLowerCase())) s.set({ folders: [...s.folders, name.trim()] });
                    moveTo(name.trim());
                  })
                }
              />
            </View>
          </Collapse>
        </View>

        {note.status === 'listening' ? <RecordingNow noteId={note.id} /> : null}
        {busy && note.status !== 'listening' && !blocks.length ? <WritingSkeleton status={note.status} /> : null}
        {note.status === 'failed' ? (
          <View style={[styles.status, { backgroundColor: colors.dangerSoft }]}>
            <T variant="footnote" tone="danger" style={{ flex: 1 }}>
              {note.error ?? 'Tentey couldn’t write this one up.'}
            </T>
            <Button label="Retry" size="sm" onPress={() => void retryNote(note.id)} />
          </View>
        ) : null}

        {note.summary ? (
          <Rise i={0} style={{ gap: 8 }}>
            <SectionLabel>Summary</SectionLabel>
            {revealing ? <TypeIn text={note.summary} /> : <Rich text={note.summary} variant="prose" />}
          </Rise>
        ) : null}

        {todos.length ? (
          <Rise i={1} after={late(1)} style={{ gap: 8 }}>
            <SectionLabel
              right={
                <T variant="caption" tone="tertiary">
                  {done ? `${done} of ${todos.length} done` : `${todos.length} to do`}
                </T>
              }
            >
              Action items
            </SectionLabel>
            <View style={[styles.card, { backgroundColor: colors.surface }]}>
              {todos.map((t) => (
                <TodoRow key={t.id} noteId={note.id} todo={t} people={note.people} onToggle={() => toggle(t)} onPress={() => editLine(t, 'action item')} />
              ))}
              <PressableScale haptic="tick" onPress={addTodo} style={[styles.addRow, { borderTopColor: colors.border }]} accessibilityLabel="Add an action item">
                <Plus size={16} color={colors.textSecondary} strokeWidth={1.8} />
                <T variant="callout" tone="secondary">
                  Add an action item
                </T>
              </PressableScale>
            </View>
          </Rise>
        ) : null}

        {decisions.length ? (
          <Rise i={2} after={late(2)} style={{ gap: 8 }}>
            <SectionLabel>Decisions</SectionLabel>
            <View style={[styles.card, { backgroundColor: colors.surface }]}>
              {decisions.map((d, i) => (
                <PressableScale
                  key={d.id}
                  haptic="tick"
                  scaleTo={0.99}
                  onPress={() => editLine(d, 'decision')}
                  style={[styles.decision, i < decisions.length - 1 && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border }]}
                >
                  <CircleCheck size={17} color={colors.text} strokeWidth={1.8} style={{ marginTop: 2 }} />
                  <Rich text={d.text} variant="callout" style={{ flex: 1 }} />
                </PressableScale>
              ))}
            </View>
          </Rise>
        ) : null}

        {structured && ready && (note.summary || todos.length || decisions.length) ? (
          <Rise i={3} after={late(3)} style={[styles.followUp, { backgroundColor: colors.surface }]}>
            <View style={styles.followHead}>
              <Mail size={17} color={colors.text} strokeWidth={1.8} />
              <T variant="headline" style={{ flex: 1 }}>
                Follow-up email
              </T>
              {note.followUp === 'sent' ? (
                <View style={[styles.badge, { backgroundColor: colors.surface3, borderColor: colors.border }]}>
                  <T variant="caption" tone="secondary">
                    Sent
                  </T>
                </View>
              ) : null}
            </View>
            {/* The email only shows once there's an account to send it from. */}
            {mailConnected ? (
            <PressableScale haptic="tick" scaleTo={0.99} onPress={() => sendFollowUp()} style={[styles.preview, { backgroundColor: colors.bg, borderColor: colors.border }]} accessibilityLabel="Open the follow-up email">
              <T variant="subhead" weight="600" numberOfLines={1}>
                {draft.subject}
              </T>
              <T variant="footnote" tone="secondary" numberOfLines={4}>
                {draft.body.split('\n').slice(2).filter(Boolean).join('\n')}
              </T>
            </PressableScale>
            ) : (
              <T variant="footnote" tone="secondary">
                Tentey writes it from this note and sends it from your own email. Connect Gmail once and it goes out in a tap.
              </T>
            )}
            <View style={styles.followActions}>
              <Button label={note.followUp === 'sent' ? 'Send it again' : mailConnected ? 'Review and send' : 'Send the follow-up'} size="md" icon={<Mail size={16} color={colors.onAccent} strokeWidth={2} />} onPress={() => sendFollowUp()} />
              <Button label="Share" size="md" variant="secondary" icon={<Share size={16} color={colors.text} strokeWidth={1.9} />} onPress={share} />
            </View>
            <PressableScale haptic="tick" onPress={() => sendFollowUp({ invite: '1' })} style={styles.link}>
              <CalendarDays size={14} color={colors.textSecondary} strokeWidth={1.8} />
              <T variant="footnote" tone="secondary">
                Send it with an invite to meet again
              </T>
            </PressableScale>
          </Rise>
        ) : null}

        {note.plans?.length ? (
          <View style={{ gap: 4 }}>
            <SectionLabel>Add to your calendar</SectionLabel>
            <View>
              {note.plans.map((p, i) => (
                <PlanRow key={p.id} noteId={note.id} plan={p} last={i === (note.plans?.length ?? 0) - 1} />
              ))}
            </View>
          </View>
        ) : null}

        {busy && !blocks.length ? null : (
          <Rise i={4} after={late(4)} style={{ gap: 10 }}>
            {structured && parts.body.length && (note.summary || todos.length || decisions.length) ? <SectionLabel>Notes</SectionLabel> : null}
            <BlockEditor
              ref={editor}
              blocks={parts.body}
              onChange={changeBody}
              focused={focused}
              onFocus={setFocused}
              onToggle={toggle}
              placeholder="Start writing…"
            />
            {!busy && !parts.body.length ? (
              <PressableScale haptic="tick" onPress={() => editor.current?.focusFirst()} style={{ paddingVertical: 6 }}>
                <T variant="body" tone="tertiary">
                  {structured ? 'Add your own notes…' : 'Start writing…'}
                </T>
              </PressableScale>
            ) : null}
          </Rise>
        )}

        {transcript ? (
          <View>
            <PressableScale haptic="tick" onPress={() => setShowTranscript((v) => !v)} style={[styles.transcriptHead, { borderTopColor: colors.border }]} accessibilityLabel={showTranscript ? 'Hide transcript' : 'Show transcript'}>
              <T variant="subhead" tone="secondary" style={{ flex: 1 }}>
                Transcript
              </T>
              <Animated.View style={chevron}>
                <ChevronDown size={16} color={colors.textTertiary} />
              </Animated.View>
            </PressableScale>
            <Collapse open={showTranscript}>
              <T variant="footnote" tone="secondary" selectable style={{ lineHeight: 21, paddingTop: 10 }}>
                {transcript}
              </T>
            </Collapse>
          </View>
        ) : null}
      </ScrollView>

      {editing && !titleFocused ? (
        <View style={{ paddingBottom: Platform.OS === 'ios' ? 0 : insets.bottom }}>
          <BlockToolbar current={current} onType={(t) => editor.current?.setType(t)} onDone={() => (Keyboard.dismiss(), setFocused(null))} />
        </View>
      ) : null}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.gutter, paddingBottom: 2 },
  pill: { flexDirection: 'row', alignItems: 'center', height: 40, borderRadius: 20, paddingHorizontal: 4 },
  pillBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  shareBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 40, paddingLeft: 12, paddingRight: 10 },
  pillRule: { width: StyleSheet.hairlineWidth, height: 18 },
  banner: { height: 120, marginHorizontal: -space.gutter, marginTop: -8 },
  metaRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', columnGap: 10, rowGap: 6 },
  folder: { flexDirection: 'row', alignItems: 'center', gap: 5, height: 24, paddingHorizontal: 9, borderRadius: 8, maxWidth: 160 },
  folders: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingTop: 4 },
  status: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: radius.md },
  card: { borderRadius: radius.lg, borderCurve: 'continuous', paddingHorizontal: 16 },
  addRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 13, borderTopWidth: StyleSheet.hairlineWidth },
  decision: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingVertical: 12 },
  followUp: { borderRadius: radius.lg, borderCurve: 'continuous', padding: 16, gap: 12 },
  followHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  badge: { paddingHorizontal: 8, height: 22, borderRadius: 11, justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth },
  preview: { borderRadius: radius.sm, padding: 12, gap: 4, borderWidth: StyleSheet.hairlineWidth },
  followActions: { gap: 8 },
  link: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', paddingVertical: 2 },
  transcriptHead: { flexDirection: 'row', alignItems: 'center', paddingTop: 16, borderTopWidth: StyleSheet.hairlineWidth },
});
