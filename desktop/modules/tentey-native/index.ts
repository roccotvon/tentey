import { NativeModules } from 'react-native';

type NativeStore = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
};

const native: NativeStore | undefined = NativeModules.TenteySecureStore;

/**
 * Each stored value is split into pieces this long. The Windows Credential Locker and the Mac
 * Keychain both hold a full Supabase session, but small pieces keep well inside every limit.
 */
const PIECE = 1000;

function pieceKey(key: string, i: number) {
  return `${key}.${i}`;
}

async function readCount(key: string): Promise<number> {
  const head = await native!.getItem(key);
  if (!head) return 0;
  const n = Number(head);
  return Number.isInteger(n) && n > 0 ? n : 0;
}

/**
 * The session store: the Mac Keychain on macOS and the Windows Credential Locker
 * (PasswordVault) on Windows. Same shape as the storage Supabase Auth expects.
 */
export const secureStore = {
  available: !!native,

  async getItem(key: string): Promise<string | null> {
    if (!native) return null;
    const n = await readCount(key);
    if (!n) return null;
    const parts: string[] = [];
    for (let i = 0; i < n; i++) {
      const part = await native.getItem(pieceKey(key, i));
      if (part == null) return null;
      parts.push(part);
    }
    return parts.join('');
  },

  async setItem(key: string, value: string): Promise<void> {
    if (!native) return;
    const old = await readCount(key);
    const n = Math.max(1, Math.ceil(value.length / PIECE));
    for (let i = 0; i < n; i++) {
      await native.setItem(
        pieceKey(key, i),
        value.slice(i * PIECE, (i + 1) * PIECE),
      );
    }
    for (let i = n; i < old; i++) await native.removeItem(pieceKey(key, i));
    await native.setItem(key, String(n));
  },

  async removeItem(key: string): Promise<void> {
    if (!native) return;
    const n = await readCount(key);
    for (let i = 0; i < n; i++) await native.removeItem(pieceKey(key, i));
    await native.removeItem(key);
  },
};
