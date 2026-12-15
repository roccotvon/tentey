import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

/**
 * Where the Supabase session (access and refresh tokens) lives: the iPhone Keychain, readable only
 * after the phone is first unlocked and never backed up to another device. A session can be bigger
 * than one Keychain item likes, so it's split into chunks. A session left in AsyncStorage by an
 * older build is moved over on first read. Web keeps using AsyncStorage (localStorage).
 */

const CHUNK = 1800;
const options: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };
// Keychain keys allow only letters, digits, '.', '-' and '_'.
const safe = (key: string) => key.replace(/[^A-Za-z0-9._-]/g, '_');

async function read(key: string): Promise<string | null> {
  const k = safe(key);
  const count = Number(await SecureStore.getItemAsync(`${k}.n`, options));
  if (!count) return null;
  const parts = await Promise.all(Array.from({ length: count }, (_, i) => SecureStore.getItemAsync(`${k}.${i}`, options)));
  return parts.some((p) => p === null) ? null : parts.join('');
}

async function remove(key: string): Promise<void> {
  const k = safe(key);
  const count = Number(await SecureStore.getItemAsync(`${k}.n`, options)) || 0;
  await Promise.all(Array.from({ length: count }, (_, i) => SecureStore.deleteItemAsync(`${k}.${i}`, options)));
  await SecureStore.deleteItemAsync(`${k}.n`, options);
}

async function write(key: string, value: string): Promise<void> {
  await remove(key);
  const k = safe(key);
  const parts = value.match(new RegExp(`[\\s\\S]{1,${CHUNK}}`, 'g')) ?? [''];
  await Promise.all(parts.map((p, i) => SecureStore.setItemAsync(`${k}.${i}`, p, options)));
  // The count goes last, so a half-written session reads as none rather than as garbage.
  await SecureStore.setItemAsync(`${k}.n`, String(parts.length), options);
}

export const sessionStorage = Platform.OS === 'web'
  ? AsyncStorage
  : {
      async getItem(key: string): Promise<string | null> {
        const v = await read(key).catch(() => null);
        if (v !== null) return v;
        const old = await AsyncStorage.getItem(key);
        if (old !== null) {
          await write(key, old).catch(() => {});
          await AsyncStorage.removeItem(key);
        }
        return old;
      },
      setItem: (key: string, value: string) => write(key, value),
      removeItem: (key: string) => remove(key),
    };
