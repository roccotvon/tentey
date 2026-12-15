import { ActionSheetIOS, Alert, Platform } from 'react-native';

export type MenuItem = { label: string; onPress: () => void; destructive?: boolean };

/** A native action sheet on iOS; an alert elsewhere (a numbered prompt on web, for previews). */
export function showMenu(items: MenuItem[], title?: string) {
  if (Platform.OS === 'ios') {
    const destructive = items.findIndex((i) => i.destructive);
    ActionSheetIOS.showActionSheetWithOptions(
      { title, options: [...items.map((i) => i.label), 'Cancel'], cancelButtonIndex: items.length, destructiveButtonIndex: destructive >= 0 ? destructive : undefined },
      (i) => items[i]?.onPress(),
    );
    return;
  }
  if (Platform.OS === 'web') {
    const answer = globalThis.prompt?.(`${title ? `${title}\n` : ''}${items.map((i, n) => `${n + 1}. ${i.label}`).join('\n')}`);
    const pick = Number(answer) - 1;
    items[pick]?.onPress();
    return;
  }
  Alert.alert(title ?? '', undefined, [...items.map((i) => ({ text: i.label, onPress: i.onPress, style: i.destructive ? ('destructive' as const) : ('default' as const) })), { text: 'Cancel', style: 'cancel' as const }]);
}

/** Asks for a line of text (iOS prompt; a browser prompt on web). */
export function askText(title: string, onDone: (text: string) => void, placeholder?: string) {
  if (Platform.OS === 'ios') {
    Alert.prompt(title, undefined, (t) => t?.trim() && onDone(t.trim()), 'plain-text', '', 'default');
    return;
  }
  const t = globalThis.prompt?.(title, placeholder ?? '');
  if (t?.trim()) onDone(t.trim());
}
