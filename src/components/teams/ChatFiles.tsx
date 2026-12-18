import { Image } from 'expo-image';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Modal, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { PressableScale, T } from '@/components/ui';
import { Download, FileText, X } from '@/components/ui/icons';
import { fileUrl, openPdf, pdfLine, shareFile, type Attachment, type Pending } from '@/services/chatFiles';
import { toast } from '@/state/ui';
import { useTheme } from '@/theme/ThemeProvider';

/** A file's signed link, asked for once it's on screen. */
function useFileUrl(path: string | undefined) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!path) return;
    let live = true;
    fileUrl(path)
      .then((u) => live && setUrl(u))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [path]);
  return { url, failed };
}

const say = (e: unknown, fallback: string) => toast(e instanceof Error ? e.message : fallback, { tone: 'warn' });

/** A message's photos (rounded thumbnails; tap for full size) and PDFs (a card; tap to read). */
export function MessageFiles({ list, mine }: { list: Attachment[] | null | undefined; mine: boolean }) {
  const photos = useMemo(() => (list ?? []).filter((a) => a.kind === 'image'), [list]);
  const pdfs = useMemo(() => (list ?? []).filter((a) => a.kind === 'pdf'), [list]);
  const [open, setOpen] = useState<number | null>(null);
  if (!list?.length) return null;
  const align = mine ? 'flex-end' : 'flex-start';
  return (
    <>
      {photos.length === 1 ? (
        <Photo a={photos[0]} one onPress={() => setOpen(0)} align={align} />
      ) : photos.length ? (
        <View style={[styles.grid, { alignSelf: align, justifyContent: mine ? 'flex-end' : 'flex-start' }]}>
          {photos.map((a, i) => (
            <Photo key={a.path} a={a} one={false} onPress={() => setOpen(i)} align={align} />
          ))}
        </View>
      ) : null}
      {pdfs.map((a) => (
        <PdfCard key={a.path} a={a} align={align} />
      ))}
      <PhotoViewer photos={photos} start={open} onClose={() => setOpen(null)} />
    </>
  );
}

function Photo({ a, one, onPress, align }: { a: Attachment; one: boolean; onPress: () => void; align: 'flex-start' | 'flex-end' }) {
  const { colors } = useTheme();
  const { url, failed } = useFileUrl(a.path);
  // One photo keeps its shape (up to 240 by 300); several sit in a grid of squares.
  const ratio = a.width && a.height ? a.height / a.width : 0.75;
  const w = one ? Math.min(240, 300 / ratio) : 118;
  const h = one ? Math.round(w * ratio) : 118;
  return (
    <PressableScale scaleTo={0.97} onPress={onPress} accessibilityLabel={`Photo, ${a.name}. Opens full size`} style={[styles.photo, { width: w, height: h, alignSelf: one ? align : undefined, backgroundColor: colors.surface, borderColor: colors.border }]}>
      {url ? <Image source={{ uri: url, cacheKey: a.path }} style={StyleSheet.absoluteFill} contentFit="cover" transition={200} recyclingKey={a.path} /> : null}
      {failed ? (
        <View style={styles.center}>
          <T variant="caption" tone="tertiary">
            Couldn’t load
          </T>
        </View>
      ) : null}
    </PressableScale>
  );
}

/**
 * A PDF: its first page (when the desktop app drew one) or a drawn page, on a soft grey desk, with
 * its name and size under it. Tap to read it; the arrow shares or saves it.
 */
function PdfCard({ a, align }: { a: Attachment; align: 'flex-start' | 'flex-end' }) {
  const { colors } = useTheme();
  const [busy, setBusy] = useState<'open' | 'share' | null>(null);
  const go = async (what: 'open' | 'share') => {
    if (busy) return;
    setBusy(what);
    try {
      await (what === 'open' ? openPdf(a) : shareFile(a));
    } catch (e) {
      say(e, what === 'open' ? 'Couldn’t open it' : 'Couldn’t share it');
    } finally {
      setBusy(null);
    }
  };
  return (
    <View style={[styles.pdf, { alignSelf: align, backgroundColor: colors.bg, borderColor: colors.border }]}>
      <PressableScale scaleTo={0.98} onPress={() => void go('open')} accessibilityLabel={`PDF, ${a.name}, ${pdfLine(a)}. Opens it`}>
        <View style={[styles.desk, { backgroundColor: colors.surface }]}>
          {a.thumb ? <PageShot path={a.thumb} name={a.name} /> : <DrawnPage name={a.name} />}
          {busy === 'open' ? (
            <View style={[styles.center, { backgroundColor: 'rgba(255,255,255,0.6)' }]}>
              <ActivityIndicator color={colors.text} />
            </View>
          ) : null}
        </View>
        <View style={[styles.foot, { borderTopColor: colors.border }]}>
          <View style={[styles.tag, { backgroundColor: colors.text }]}>
            <T variant="caption" weight="700" style={{ color: colors.bg, fontSize: 10, letterSpacing: 0.4 }}>
              PDF
            </T>
          </View>
          <View style={{ flex: 1 }}>
            <T variant="subhead" weight="600" numberOfLines={1}>
              {a.name.replace(/\.pdf$/i, '')}
            </T>
            <T variant="caption" tone="tertiary">
              {pdfLine(a)}
            </T>
          </View>
        </View>
      </PressableScale>
      <PressableScale haptic="tick" scaleTo={0.9} hitSlop={8} onPress={() => void go('share')} accessibilityLabel={`Share or save ${a.name}`} style={styles.share}>
        {busy === 'share' ? <ActivityIndicator size="small" color={colors.textSecondary} /> : <Download size={17} color={colors.textSecondary} strokeWidth={1.8} />}
      </PressableScale>
    </View>
  );
}

/** The PDF's own first page, top-aligned. */
function PageShot({ path, name }: { path: string; name: string }) {
  const { url, failed } = useFileUrl(path);
  if (failed) return <DrawnPage name={name} />;
  return (
    <View style={[styles.page, { overflow: 'hidden' }]}>
      {url ? <Image source={{ uri: url, cacheKey: path }} style={StyleSheet.absoluteFill} contentFit="cover" contentPosition="top" transition={200} /> : null}
    </View>
  );
}

/**
 * A page drawn for a PDF with no picture of its own: its title in ink, then grey lines of "text"
 * whose lengths come from the name, so each file looks a little different. Matches the desktop.
 */
export function DrawnPage({ name }: { name: string }) {
  const widths = useMemo(() => {
    let h = 7;
    for (const c of name) h = (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0;
    return Array.from({ length: 9 }, (_, i) => {
      h = (Math.imul(h, 1103515245) + 12345) >>> 0;
      return i === 3 || i === 7 ? 0 : 52 + (h % 46);
    });
  }, [name]);
  return (
    <View style={[styles.page, styles.drawn]}>
      <View style={styles.fold} />
      <T variant="caption" weight="700" numberOfLines={2} style={{ color: '#111110', marginBottom: 4, fontSize: 12 }}>
        {name.replace(/\.pdf$/i, '')}
      </T>
      {widths.map((w, i) => (w ? <View key={i} style={[styles.line, { width: `${w}%` }]} /> : <View key={i} style={{ height: 2 }} />))}
    </View>
  );
}

/** Photos at full size on black: swipe between them, pinch to zoom, share or save one. */
function PhotoViewer({ photos, start, onClose }: { photos: Attachment[]; start: number | null; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const [i, setI] = useState(start ?? 0);
  const [sharing, setSharing] = useState(false);
  useEffect(() => {
    if (start !== null) setI(start);
  }, [start]);
  const a = photos[i];
  return (
    <Modal visible={start !== null} animationType="fade" presentationStyle="overFullScreen" transparent onRequestClose={onClose} statusBarTranslucent>
      <View style={{ flex: 1, backgroundColor: '#000' }}>
        {start !== null ? (
          <FlatList
            data={photos}
            horizontal
            pagingEnabled
            initialScrollIndex={start}
            getItemLayout={(_, index) => ({ length: width, offset: width * index, index })}
            showsHorizontalScrollIndicator={false}
            keyExtractor={(p) => p.path}
            onMomentumScrollEnd={(e) => setI(Math.round(e.nativeEvent.contentOffset.x / width))}
            renderItem={({ item }) => <FullPhoto a={item} width={width} height={height} />}
          />
        ) : null}
        <Animated.View entering={FadeIn.duration(180)} exiting={FadeOut.duration(120)} style={[styles.viewerBar, { top: insets.top + 6 }]}>
          <PressableScale haptic="tick" hitSlop={10} onPress={onClose} accessibilityLabel="Close" style={styles.viewerButton}>
            <X size={20} color="#fff" strokeWidth={2} />
          </PressableScale>
          {photos.length > 1 ? (
            <T variant="footnote" weight="600" style={{ color: '#fff' }}>
              {i + 1} of {photos.length}
            </T>
          ) : (
            <View />
          )}
          <PressableScale
            haptic="tick"
            hitSlop={10}
            disabled={!a || sharing}
            onPress={() => {
              if (!a) return;
              setSharing(true);
              shareFile(a)
                .catch((e: unknown) => say(e, 'Couldn’t share it'))
                .finally(() => setSharing(false));
            }}
            accessibilityLabel="Share or save this photo"
            style={styles.viewerButton}
          >
            {sharing ? <ActivityIndicator color="#fff" /> : <Download size={19} color="#fff" strokeWidth={2} />}
          </PressableScale>
        </Animated.View>
      </View>
    </Modal>
  );
}

function FullPhoto({ a, width, height }: { a: Attachment; width: number; height: number }) {
  const { url, failed } = useFileUrl(a.path);
  return (
    <ScrollView
      style={{ width, height }}
      contentContainerStyle={{ width, height, alignItems: 'center', justifyContent: 'center' }}
      maximumZoomScale={4}
      minimumZoomScale={1}
      centerContent
      showsHorizontalScrollIndicator={false}
      showsVerticalScrollIndicator={false}
      bouncesZoom
    >
      {url ? (
        <Image source={{ uri: url, cacheKey: a.path }} style={{ width, height }} contentFit="contain" transition={150} accessibilityLabel={a.name} />
      ) : failed ? (
        <T variant="footnote" style={{ color: '#9c9c96' }}>
          Couldn’t load this photo
        </T>
      ) : (
        <ActivityIndicator color="#fff" />
      )}
    </ScrollView>
  );
}

/** The files waiting in the message box, each with a way to take it out. */
export function FileTray({ pending, sending, onRemove }: { pending: Pending[]; sending: boolean; onRemove: (id: string) => void }) {
  const { colors } = useTheme();
  if (!pending.length) return null;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tray} keyboardShouldPersistTaps="handled">
      {pending.map((p) => (
        <Animated.View key={p.id} entering={FadeIn.duration(160)} exiting={FadeOut.duration(120)} style={{ opacity: sending ? 0.6 : 1 }}>
          {p.kind === 'image' ? (
            <Image source={{ uri: p.uri }} style={[styles.chipPhoto, { borderColor: colors.border }]} contentFit="cover" />
          ) : (
            <View style={[styles.chipPdf, { backgroundColor: colors.bg, borderColor: colors.border }]}>
              <FileText size={18} color={colors.text} strokeWidth={1.8} />
              <View style={{ maxWidth: 150 }}>
                <T variant="caption" weight="600" numberOfLines={1}>
                  {p.name}
                </T>
                <T variant="caption" tone="tertiary" style={{ fontSize: 11 }}>
                  {pdfLine(p)}
                </T>
              </View>
            </View>
          )}
          {sending ? null : (
            <PressableScale haptic="tick" hitSlop={8} onPress={() => onRemove(p.id)} accessibilityLabel={`Remove ${p.name}`} style={[styles.chipX, { backgroundColor: colors.text, borderColor: colors.bg }]}>
              <X size={11} color={colors.bg} strokeWidth={2.6} />
            </PressableScale>
          )}
        </Animated.View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  center: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, width: 240 },
  photo: { borderRadius: 16, overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth },
  pdf: { width: 232, borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  desk: { height: 136, paddingHorizontal: 22, paddingTop: 14, overflow: 'hidden' },
  page: {
    flex: 1,
    borderTopLeftRadius: 6,
    borderTopRightRadius: 6,
    backgroundColor: '#fff',
    shadowColor: '#000',
    shadowOpacity: 0.08,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
  },
  drawn: { paddingHorizontal: 16, paddingTop: 16, gap: 6, overflow: 'hidden' },
  fold: { position: 'absolute', top: 0, right: 0, width: 16, height: 16, borderBottomLeftRadius: 5, backgroundColor: '#e7e7e7' },
  line: { height: 4, borderRadius: 2, backgroundColor: '#e4e4e4' },
  foot: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingLeft: 12, paddingRight: 46, paddingVertical: 10, borderTopWidth: StyleSheet.hairlineWidth },
  tag: { borderRadius: 6, paddingHorizontal: 6, paddingVertical: 3 },
  share: { position: 'absolute', right: 8, bottom: 9, width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  viewerBar: { position: 'absolute', left: 12, right: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  viewerButton: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.16)' },
  tray: { gap: 10, paddingHorizontal: 12, paddingTop: 10, paddingBottom: 4 },
  chipPhoto: { width: 60, height: 60, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth },
  chipPdf: { height: 60, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth },
  chipX: { position: 'absolute', top: -6, right: -6, width: 20, height: 20, borderRadius: 10, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
});
