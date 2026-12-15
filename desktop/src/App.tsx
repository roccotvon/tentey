import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  StatusBar,
  StyleSheet,
  View,
  type ViewProps,
} from 'react-native';

import { Fade } from './components/Fade';
import { SearchBox } from './components/SearchBox';
import { Sidebar } from './components/Sidebar';
import { useSession } from './lib/useSession';
import { NAV, type PaneId } from './nav';
import { PlaceholderPane } from './panes/PlaceholderPane';
import { SignInPane } from './panes/SignInPane';
import { color } from './theme';

type KeyEvent = {
  nativeEvent: {
    key: string;
    ctrlKey?: boolean;
    metaKey?: boolean;
    shiftKey?: boolean;
    altKey?: boolean;
  };
};

/**
 * View with the desktop keyboard props that react-native-windows and react-native-macos add
 * (the core react-native types don't know them).
 */
const KeyView = View as unknown as React.ComponentType<
  ViewProps & {
    ref?: React.Ref<View>;
    onKeyDown?: (e: KeyEvent) => void;
    keyDownEvents?: { key: string; metaKey?: boolean; ctrlKey?: boolean }[];
    focusable?: boolean;
    enableFocusRing?: boolean;
  }
>;

const IS_MAC = Platform.OS === 'macos';
const DIGITS = NAV.map(n => n.shortcut);

/** macOS only delivers the keys a view says it handles. */
const MAC_KEYS = [
  { key: 'k', metaKey: true },
  ...DIGITS.map(d => ({ key: d, metaKey: true })),
  { key: 'Escape' },
  { key: 'ArrowUp' },
  { key: 'ArrowDown' },
];

export default function App() {
  const { session, ready } = useSession();
  const [pane, setPane] = useState<PaneId>('home');
  const [visited, setVisited] = useState<Set<PaneId>>(() => new Set(['home']));
  const [searching, setSearching] = useState(false);
  const [move, setMove] = useState<{ n: number; dir: -1 | 1 }>({
    n: 0,
    dir: 1,
  });
  const root = useRef<View>(null);

  const select = useCallback((id: PaneId) => {
    setPane(id);
    setVisited(v => (v.has(id) ? v : new Set(v).add(id)));
    setSearching(false);
  }, []);

  // Signing in from the Sign in pane takes you home; signing out leaves you where you are.
  const wasSignedIn = useRef(false);
  useEffect(() => {
    if (session && !wasSignedIn.current && pane === 'account') select('home');
    wasSignedIn.current = !!session;
  }, [session, pane, select]);

  // Give the window's root the keyboard so shortcuts work before anything is clicked.
  useEffect(() => {
    const t = setTimeout(
      () =>
        (root.current as unknown as { focus?: () => void } | null)?.focus?.(),
      200,
    );
    return () => clearTimeout(t);
  }, []);

  const onKeyDown = (e: KeyEvent) => {
    const { key, ctrlKey, metaKey } = e.nativeEvent;
    const mod = IS_MAC ? metaKey : ctrlKey;
    const k = key.length === 1 ? key.toLowerCase() : key;
    if (mod && k === 'k') {
      setSearching(s => !s);
      return;
    }
    if (mod && DIGITS.includes(k)) {
      const hit = NAV.find(n => n.shortcut === k);
      if (hit) select(hit.id);
      return;
    }
    if (!searching) return;
    if (k === 'Escape') setSearching(false);
    else if (k === 'ArrowDown') setMove(m => ({ n: m.n + 1, dir: 1 }));
    else if (k === 'ArrowUp') setMove(m => ({ n: m.n + 1, dir: -1 }));
  };

  const signedIn = !!session;

  return (
    <KeyView
      ref={root}
      style={styles.window}
      focusable
      enableFocusRing={false}
      onKeyDown={onKeyDown}
      keyDownEvents={IS_MAC ? MAC_KEYS : undefined}
    >
      <StatusBar barStyle="dark-content" />
      <Sidebar
        selected={pane}
        onSelect={select}
        onSearch={() => setSearching(true)}
        email={session?.user.email ?? null}
      />

      <View style={styles.main}>
        {!ready ? (
          <View style={styles.center}>
            <ActivityIndicator color={color.textTertiary} />
          </View>
        ) : (
          <>
            {/* Panes sit on top of each other; switching only fades them. Each mounts on first visit. */}
            {NAV.filter(n => visited.has(n.id)).map(n => (
              <Fade
                key={n.id}
                visible={pane === n.id}
                style={StyleSheet.absoluteFill}
              >
                <PlaceholderPane
                  item={n}
                  signedIn={signedIn}
                  onSignIn={() => select('account')}
                />
              </Fade>
            ))}
            {visited.has('account') ? (
              <Fade
                visible={pane === 'account'}
                style={StyleSheet.absoluteFill}
              >
                <SignInPane session={session} active={pane === 'account'} />
              </Fade>
            ) : null}
          </>
        )}
      </View>

      <SearchBox
        open={searching}
        onClose={() => setSearching(false)}
        onGo={select}
        move={move}
      />
    </KeyView>
  );
}

const styles = StyleSheet.create({
  window: { flex: 1, flexDirection: 'row', backgroundColor: color.bg },
  main: { flex: 1, backgroundColor: color.bg },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});
