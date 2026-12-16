import { useEffect, useState } from 'react';
import { Modal, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import Animated, { Easing, FadeInDown, useAnimatedStyle } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { closeDialog, registerDialogHost, useDialog, useDialogHosts, type Dialog, type DialogButton } from '@/lib/dialog';
import { haptics } from '@/theme/haptics';
import { useTheme } from '@/theme/ThemeProvider';
import { inputType, radius } from '@/theme/tokens';

import { Button } from './Button';
import { PressableScale } from './PressableScale';
import { T } from './Text';

/** A short, plain rise: no bounce, no zoom. */
const rise = FadeInDown.duration(220).easing(Easing.out(Easing.cubic)).withInitialValues({ transform: [{ translateY: 14 }] });

/**
 * Draws whatever popup `@/lib/dialog` has open: a card that rises from the bottom over a dimmed
 * (never blurred) screen. Alerts and prompts stack their buttons full width, in thumb reach.
 * The app's root has one host; each sheet adds a `nested` one, and only the newest host draws.
 */
export function DialogHost({ nested = false }: { nested?: boolean }) {
  const [me, setMe] = useState(0);
  useEffect(() => {
    if (!nested) return;
    const h = registerDialogHost();
    setMe(h.id);
    return h.unregister;
  }, [nested]);
  const active = useDialogHosts((s) => (s.ids.length ? s.ids[s.ids.length - 1] : 0));
  const open = useDialog((s) => (active === me ? s.open : null));
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  // Just above the home indicator with the keyboard down; just above the keyboard when it's up.
  // One measure only (the keyboard's own height): a KeyboardAvoidingView on top of it lifted the
  // card twice inside sheets, leaving it floating high on iPhone.
  const kb = useReanimatedKeyboardAnimation();
  const low = Math.max(insets.bottom, 12) + 4;
  const seat = useAnimatedStyle(() => ({ paddingBottom: Math.max(low, Math.abs(kb.height.value) + 10) }));
  if (!open) return null;

  const dismiss = () => {
    if (open.kind === 'prompt') open.resolve(null);
    if (open.kind === 'alert') open.buttons.find((b) => b.style === 'cancel')?.onPress?.();
    closeDialog();
  };

  return (
    <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={dismiss}>
      <View style={styles.fill}>
        <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: colors.scrim }]} onPress={dismiss} accessibilityLabel="Close" />
        <Animated.View style={[styles.bottom, seat]} pointerEvents="box-none">
          <Animated.View key={open.id} entering={rise} style={[styles.card, { backgroundColor: colors.bgElevated, borderColor: colors.border }]}>
            <Body dialog={open} />
          </Animated.View>
        </Animated.View>
      </View>
    </Modal>
  );
}

function Body({ dialog }: { dialog: Dialog }) {
  if (dialog.kind === 'menu') return <MenuBody dialog={dialog} />;
  if (dialog.kind === 'prompt') return <PromptBody dialog={dialog} />;
  return <AlertBody dialog={dialog} />;
}

function Heading({ title, message }: { title?: string; message?: string }) {
  if (!title && !message) return null;
  return (
    <View style={styles.heading}>
      {title ? <T variant="title3">{title}</T> : null}
      {message ? (
        <T variant="callout" tone="secondary">
          {message}
        </T>
      ) : null}
    </View>
  );
}

function AlertBody({ dialog }: { dialog: Extract<Dialog, { kind: 'alert' }> }) {
  // The action first, Cancel last and quiet.
  const ordered = [...dialog.buttons.filter((b) => b.style !== 'cancel'), ...dialog.buttons.filter((b) => b.style === 'cancel')];
  const press = (b: DialogButton) => {
    if (b.style === 'destructive') haptics.warning();
    closeDialog();
    b.onPress?.();
  };
  return (
    <View style={styles.pad}>
      <Heading title={dialog.title} message={dialog.message} />
      <View style={styles.buttons}>
        {ordered.map((b, i) => (
          <Button
            key={`${b.text}-${i}`}
            label={b.text}
            size="md"
            variant={b.style === 'cancel' ? 'ghost' : b.style === 'destructive' ? 'danger' : i === 0 ? 'primary' : 'secondary'}
            onPress={() => press(b)}
          />
        ))}
      </View>
    </View>
  );
}

function MenuBody({ dialog }: { dialog: Extract<Dialog, { kind: 'menu' }> }) {
  const { colors } = useTheme();
  return (
    <View>
      {dialog.title ? (
        <T variant="footnote" tone="tertiary" align="center" style={styles.menuTitle}>
          {dialog.title}
        </T>
      ) : null}
      {dialog.items.map((item, i) => (
        <PressableScale
          key={`${item.label}-${i}`}
          haptic="tick"
          scaleTo={0.98}
          onPress={() => {
            closeDialog();
            item.onPress();
          }}
          accessibilityLabel={item.label}
          style={[styles.menuRow, (i > 0 || dialog.title) && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }]}
        >
          <T variant="body" style={item.destructive ? { color: colors.danger } : undefined}>
            {item.label}
          </T>
        </PressableScale>
      ))}
      <View style={[styles.cancelWrap, { borderTopColor: colors.border }]}>
        <Button label="Cancel" variant="ghost" size="md" onPress={closeDialog} />
      </View>
    </View>
  );
}

function PromptBody({ dialog }: { dialog: Extract<Dialog, { kind: 'prompt' }> }) {
  const { colors } = useTheme();
  const [text, setText] = useState(dialog.initial ?? '');
  useEffect(() => {
    setText(dialog.initial ?? '');
  }, [dialog]);
  const done = () => {
    const v = text.trim();
    closeDialog();
    dialog.resolve(v || null);
  };
  return (
    <View style={styles.pad}>
      <Heading title={dialog.title} message={dialog.message} />
      <TextInput
        value={text}
        onChangeText={setText}
        placeholder={dialog.placeholder}
        placeholderTextColor={colors.textTertiary}
        autoFocus
        returnKeyType="done"
        onSubmitEditing={done}
        style={[inputType.body, styles.input, { color: colors.text, backgroundColor: colors.surface, borderColor: colors.border }]}
      />
      <View style={styles.buttons}>
        <Button label={dialog.confirm} size="md" disabled={!text.trim()} onPress={done} />
        <Button
          label="Cancel"
          size="md"
          variant="ghost"
          onPress={() => {
            closeDialog();
            dialog.resolve(null);
          }}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  bottom: { flex: 1, justifyContent: 'flex-end', paddingHorizontal: 10 },
  card: { width: '100%', maxWidth: 460, alignSelf: 'center', borderRadius: 28, borderCurve: 'continuous', borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  pad: { padding: 20, gap: 18 },
  heading: { gap: 6 },
  buttons: { gap: 8 },
  menuTitle: { paddingTop: 16, paddingBottom: 10, paddingHorizontal: 20 },
  menuRow: { minHeight: 54, justifyContent: 'center', paddingHorizontal: 22 },
  cancelWrap: { borderTopWidth: StyleSheet.hairlineWidth, padding: 8 },
  input: { height: 50, borderRadius: radius.pill, paddingHorizontal: 18, borderWidth: StyleSheet.hairlineWidth },
});
