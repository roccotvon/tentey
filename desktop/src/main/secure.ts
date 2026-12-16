import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { app, safeStorage } from 'electron';

/**
 * The sign-in session, encrypted with the operating system's key store: DPAPI under your Windows
 * account, the login Keychain on a Mac. Only this app, signed in as you, can read it back. If the
 * computer has no key store (some Linux desktops), the session lives in memory and you sign in
 * again next launch; nothing is ever written in plain text.
 */
const file = () => join(app.getPath('userData'), 'session.bin');
let cache: Record<string, string> | null = null;

function all(): Record<string, string> {
  if (cache) return cache;
  cache = {};
  try {
    if (existsSync(file()) && safeStorage.isEncryptionAvailable()) {
      cache = JSON.parse(safeStorage.decryptString(readFileSync(file())));
    }
  } catch (error) {
    console.error('Could not read the saved session', error);
  }
  return cache!;
}

function write() {
  if (!safeStorage.isEncryptionAvailable()) return;
  try {
    writeFileSync(file(), safeStorage.encryptString(JSON.stringify(all())));
  } catch (error) {
    console.error('Could not save the session', error);
  }
}

export const secure = {
  get: (key: string): string | null => all()[key] ?? null,
  set: (key: string, value: string) => {
    all()[key] = value;
    write();
  },
  remove: (key: string) => {
    delete all()[key];
    write();
  },
};
