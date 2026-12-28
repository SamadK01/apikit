import { KeyValueStorage, TokenStorage } from '../types';

const TOKEN_KEY = 'apikit_token';
let _mmkvInstance: any = null;

function getMMKV(): any {
  if (!_mmkvInstance) {
    try {
      // Keep `require` directly inside try/catch so Metro treats react-native-mmkv as optional.
      const mod = require('react-native-mmkv');
      // Supports both react-native-mmkv v4 (`createMMKV`) and v3 (`new MMKV()`).
      if (typeof mod?.createMMKV === 'function') {
        _mmkvInstance = mod.createMMKV();
      } else if (typeof mod?.MMKV === 'function') {
        _mmkvInstance = new mod.MMKV();
      } else {
        return null;
      }
    } catch {
      console.warn('ApiKit: react-native-mmkv is not installed or not supported in this environment. Install it via: npm install react-native-mmkv');
      return null;
    }
  }
  return _mmkvInstance;
}

/** Supports both MMKV v4 (`remove`) and MMKV v3 (`delete`). */
function removeMMKVKey(storage: any, key: string): void {
  if (!storage) return;
  if (typeof storage.remove === 'function') {
    storage.remove(key);
  } else if (typeof storage.delete === 'function') {
    storage.delete(key);
  }
}

export function createMMKVTokenStorage(customInstance?: any): TokenStorage {
  return {
    async getToken() {
      try {
        const storage = customInstance || getMMKV();
        return storage ? storage.getString(TOKEN_KEY) || null : null;
      } catch (error) {
        console.warn('ApiKit: MMKV getToken error:', error);
        return null;
      }
    },
    async setToken(token: string) {
      try {
        const storage = customInstance || getMMKV();
        if (storage) {
          storage.set(TOKEN_KEY, token);
        }
      } catch (error) {
        console.warn('ApiKit: MMKV setToken error:', error);
      }
    },
    async removeToken() {
      try {
        const storage = customInstance || getMMKV();
        removeMMKVKey(storage, TOKEN_KEY);
      } catch (error) {
        console.warn('ApiKit: MMKV removeToken error:', error);
      }
    },
  };
}

export const mmkvToken: TokenStorage = createMMKVTokenStorage();

/** Creates a general-purpose MMKV adapter (v3 & v4 compatible), suitable for offlineQueue persistence. */
export function createMMKVStorage(customInstance?: any): KeyValueStorage {
  return {
    getItem(key) {
      try { return (customInstance || getMMKV())?.getString(key) || null; } catch { return null; }
    },
    setItem(key, value) {
      try { (customInstance || getMMKV())?.set(key, value); } catch { /* unavailable storage */ }
    },
    removeItem(key) {
      try { removeMMKVKey(customInstance || getMMKV(), key); } catch { /* unavailable storage */ }
    },
  };
}

export const mmkvStorage: KeyValueStorage = createMMKVStorage();
