import * as Clipboard from 'expo-clipboard';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { NoteBanner } from '@/components/notes/Banner';
import { BlockEditor, BlockToolbar, type BlockEditorHandle } from '@/components/notes/BlockEditor';
import { timeOf } from '@/components/notes/NoteCard';
import { PlanRow } from '@/components/notes/PlanRow';
import { Rich } from '@/components/notes/Rich';
import { Button, Chip, IconButton, Loader, PressableScale, SectionLabel, T } from '@/components/ui';
import { CalendarDays, ChevronDown, ChevronLeft, Ellipsis, FileText, ImagePlus, Mail, Share, Users } from '@/components/ui/icons';
import { noteAsText } from '@/domain/blocks';
import type { Block } from '@/domain/types';
import { deleteNote, readableTranscript, retryNote } from '@/features/listen/pipeline';
import { askText, showMenu } from '@/lib/menu';
import { cancelTodo, remindTodo } from '@/services/notify';
import { useNotes, useSegments } from '@/state/notes';
import { useSettings } from '@/state/settings';
import { toast, useUI } from '@/state/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { space, type as typeScale } from '@/theme/tokens';

const BUSY: Record<string, string> = {
  listening: 'Tentey is still listening. Your notes are written a minute or two after the conversation ends.',
  transcribing: 'Transcribing…',
  writing: 'Writing up your notes…',
};

function whenLabel(t: number): string {
  const d = new Date(t);
  const today = new Date();
  const y = new Date(today.getTime() - 86_400_000);
  const day =
    d.toDateString() === today.toDateString() ? 'Today' : d.toDateString() === y.toDateString() ? 'Yesterday' : d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
  return `${day} ${timeOf(t)}`;
}

/** A note: serif title, when and who, then the body as editable blocks. Everything saves as you type. */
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

  if (!note) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top + 8, paddingHorizontal: space.gutter, gap: 20 }}>
        <IconButton icon={ChevronLeft} label="Back" onPress={() => router.back()} />
        <T variant="serif">This note is gone</T>
      </View>
    );
  }

  const busy = BUSY[note.status];
  const transcript = segments ? readableTranscript(segments) : '';
  const editing = focused !== null;
  const current = blocks.find((b) => b.id === focused)?.type;

  const changeBlocks = (next: Block[]) => {
    dirty.current.blocks = true;
    setBlocks(next);
  };

  const toggle = (b: Block) => {
    changeBlocks(blocks.map((x) => (x.id === b.id ? { ...x, done: !x.done } : x)));
    toggleTodo(note.id, b.id);
    if (!b.done) void cancelTodo(b.id);
    else void remindTodo(note.id, { ...b, done: false });
  };

  const moveTo = (folder: string | undefined) => {
    update(note.id, { folder, updatedAt: Date.now() });
    setPicking(false);
  };

  const more = () =>
    showMenu([
      { label: 'Text Tentey about this', onPress: () => (save(), (useUI.getState().attach(note.id), router.navigate('/ask'))) },
      { label: note.banner ? 'Change banner' : 'Add a banner', onPress: () => router.push({ pathname: '/banner/[id]', params: { id: note.id } }) },
      { label: 'Copy as text', onPress: () => void Clipboard.setStringAsync(noteAsText({ ...note, title, blocks })).then(() => toast('Copied')) },
      { label: 'Move to folder', onPress: () => setPicking(true) },
      ...(note.status === 'failed' ? [{ label: 'Try writing it again', onPress: () => void retryNote(note.id) }] : []),
      {
        label: 'Delete note',
        destructive: true,
        onPress: () =>
          showMenu([{ label: 'Delete permanently', destructive: true, onPress: () => (deleteNote(note.id), router.back()) }], 'This deletes the note and its transcript from this phone.'),
      },
    ]);

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={[styles.top, { paddingTop: insets.top + 6 }]}>
        <IconButton icon={ChevronLeft} label="Back" onPress={() => router.back()} />
        <View style={[styles.pill, { backgroundColor: colors.surface2 }]}>
          <PressableScale haptic="tick" onPress={() => (save(), router.push({ pathname: '/share/[id]', params: { id: note.id } }))} accessibilityLabel="Share" style={styles.pillBtn}>
            <Share size={17} color={colors.text} strokeWidth={1.8} />
          </PressableScale>
          <View style={[styles.pillRule, { backgroundColor: colors.borderStrong }]} />
          <PressableScale haptic="tick" onPress={more} accessibilityLabel="More" style={styles.pillBtn}>
            <Ellipsis size={18} color={colors.text} strokeWidth={1.8} />
          </PressableScale>
        </View>
      </View>

      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingHorizontal: space.gutter + 2, paddingTop: 14, paddingBottom: insets.bottom + 80, gap: 18 }}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {note.banner ? (
          <PressableScale haptic="tick" scaleTo={0.99} onPress={() => router.push({ pathname: '/banner/[id]', params: { id: note.id } })} accessibilityLabel="Change banner">
            <NoteBanner banner={note.banner} style={styles.banner} />
          </PressableScale>
        ) : null}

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
          scrollEnabled={false}
          autoFocus={note.source === 'written' && !note.title && !note.blocks.some((b) => b.text)}
          style={[typeScale.serifTitle, { color: colors.text, padding: 0 }]}
          accessibilityLabel="Title"
        />

        <View style={styles.chips}>
          <View style={[styles.meta, { backgroundColor: colors.surface }]}>
            <CalendarDays size={14} color={colors.textSecondary} strokeWidth={1.8} />
            <T variant="footnote" tone="secondary">
              {whenLabel(note.startedAt)}
            </T>
          </View>
          {note.people.length ? (
            <View style={[styles.meta, { backgroundColor: colors.surface }]}>
              <Users size={14} color={colors.textSecondary} strokeWidth={1.8} />
              <T variant="footnote" tone="secondary" numberOfLines={1} style={{ maxWidth: 200 }}>
                {note.people.join(', ')}
              </T>
            </View>
          ) : null}
          {!note.banner ? (
            <PressableScale haptic="tick" onPress={() => router.push({ pathname: '/banner/[id]', params: { id: note.id } })} style={[styles.meta, { backgroundColor: colors.surface }]} accessibilityLabel="Add a banner">
              <ImagePlus size={14} color={colors.textSecondary} strokeWidth={1.8} />
              <T variant="footnote" tone="secondary">
                Banner
              </T>
            </PressableScale>
          ) : null}
          <PressableScale haptic="tick" onPress={() => setPicking(!picking)} style={[styles.meta, { backgroundColor: colors.surface }]} accessibilityLabel="Folder">
            <FileText size={14} color={colors.textSecondary} strokeWidth={1.8} />
            <T variant="footnote" tone="secondary">
              {note.folder ?? 'Add to folder'}
            </T>
          </PressableScale>
        </View>

        {picking ? (
          <View style={styles.folders}>
            {folders.map((f) => (
              <Chip key={f} label={f} size="sm" selected={note.folder === f} onPress={() => moveTo(note.folder === f ? undefined : f)} />
            ))}
            <Chip
              label="New folder"
              size="sm"
              onPress={() =>
                askText('New folder', (name) => {
                  const s = useSettings.getState();
                  if (!s.folders.some((f) => f.toLowerCase() === name.toLowerCase())) s.set({ folders: [...s.folders, name] });
                  moveTo(name);
                })
              }
            />
          </View>
        ) : null}

        {busy ? (
          <View style={[styles.status, { backgroundColor: colors.surface }]}>
            <Loader color={colors.textSecondary} size={5} />
            <T variant="footnote" tone="secondary" style={{ flex: 1 }}>
              {busy}
            </T>
          </View>
        ) : null}
        {note.status === 'failed' ? (
          <View style={[styles.status, { backgroundColor: colors.dangerSoft }]}>
            <T variant="footnote" tone="danger" style={{ flex: 1 }}>
              {note.error ?? 'Tentey couldn’t write this one up.'}
            </T>
            <Button label="Retry" size="sm" onPress={() => void retryNote(note.id)} />
          </View>
        ) : null}

        {note.summary ? (
          <View style={[styles.summary, { borderLeftColor: colors.text }]}>
            <T variant="overline" tone="tertiary">
              Summary
            </T>
            <Rich text={note.summary} variant="prose" />
          </View>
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
          <BlockEditor
            ref={editor}
            blocks={blocks.length ? blocks : []}
            onChange={changeBlocks}
            focused={focused}
            onFocus={setFocused}
            onToggle={toggle}
            placeholder="Start writing…"
          />
        )}
        {!busy && !blocks.length ? (
          <PressableScale haptic="tick" onPress={() => editor.current?.focusFirst()} style={{ paddingVertical: 8 }}>
            <T variant="body" tone="tertiary">
              Start writing…
            </T>
          </PressableScale>
        ) : null}

        {!busy && note.status !== 'failed' && note.source === 'heard' && blocks.length ? (
          <View style={[styles.sendOut, { backgroundColor: colors.surface }]}>
            <T variant="headline">Send it out</T>
            <T variant="footnote" tone="secondary">
              {(() => {
                const open = blocks.filter((b) => b.type === 'todo' && !b.done).length;
                return open ? `${open} open action ${open === 1 ? 'item' : 'items'}. One tap sends the follow-up with all of them.` : 'One tap sends everyone the follow-up.';
              })()}
            </T>
            <View style={styles.sendRow}>
              {[
                { icon: Mail, label: 'Email follow-up', go: () => router.push({ pathname: '/compose', params: { noteId: note.id } }) },
                { icon: CalendarDays, label: 'Book next meeting', go: () => router.push({ pathname: '/compose', params: { noteId: note.id, invite: '1' } }) },
                { icon: Users, label: 'Share with team', go: () => router.push({ pathname: '/share/[id]', params: { id: note.id } }) },
              ].map(({ icon: Icon, label, go }) => (
                <PressableScale key={label} haptic="tick" onPress={() => (save(), go())} accessibilityLabel={label} style={[styles.sendBtn, { backgroundColor: colors.bg, borderColor: colors.border }]}>
                  <Icon size={18} color={colors.text} strokeWidth={1.8} />
                  <T variant="caption" weight="600" align="center">
                    {label}
                  </T>
                </PressableScale>
              ))}
            </View>
          </View>
        ) : null}

        {transcript ? (
          <View style={{ gap: 10, marginTop: 10 }}>
            <PressableScale haptic="tick" onPress={() => setShowTranscript((v) => !v)} style={[styles.transcriptHead, { borderTopColor: colors.border }]}>
              <T variant="subhead" tone="secondary" style={{ flex: 1 }}>
                Transcript
              </T>
              <View style={{ transform: [{ rotate: showTranscript ? '180deg' : '0deg' }] }}>
                <ChevronDown size={16} color={colors.textTertiary} />
              </View>
            </PressableScale>
            {showTranscript ? (
              <T variant="footnote" tone="secondary" selectable style={{ lineHeight: 21 }}>
                {transcript}
              </T>
            ) : null}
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
  sendOut: { borderRadius: 18, padding: 16, gap: 6, marginTop: 14 },
  sendRow: { flexDirection: 'row', gap: 8, marginTop: 8 },
  sendBtn: { flex: 1, alignItems: 'center', gap: 6, paddingVertical: 12, paddingHorizontal: 6, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth },
  banner: { height: 132, marginHorizontal: -(space.gutter + 2), marginTop: -14 },
  summary: { gap: 6, borderLeftWidth: 2, paddingLeft: 14, paddingVertical: 2 },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.gutter },
  pill: { flexDirection: 'row', alignItems: 'center', height: 40, borderRadius: 20, paddingHorizontal: 4 },
  pillBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  pillRule: { width: StyleSheet.hairlineWidth, height: 18 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 30, paddingHorizontal: 11, borderRadius: 9 },
  folders: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  status: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 14 },
  transcriptHead: { flexDirection: 'row', alignItems: 'center', paddingTop: 16, borderTopWidth: StyleSheet.hairlineWidth },
});
