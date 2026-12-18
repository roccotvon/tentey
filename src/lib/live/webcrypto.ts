/**
 * Random numbers for Yjs (through lib0) on the phone. lib0's own React Native build needs a
 * package we don't ship, so metro.config.js points `lib0/webcrypto` here instead.
 */
import * as Crypto from 'expo-crypto';

export const getRandomValues = <T extends ArrayBufferView>(array: T): T => {
  // expo-crypto fills whole bytes; handing it the bytes works for any typed array.
  Crypto.getRandomValues(new Uint8Array(array.buffer, array.byteOffset, array.byteLength));
  return array;
};

/** Yjs doesn't use it; lib0 exports it, so it's here as nothing. */
export const subtle = undefined;
