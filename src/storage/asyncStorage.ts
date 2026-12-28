import { ApiCache, KeyValueStorage, TokenStorage } from '../types';

const TOKEN_KEY = 'apikit_token';

export const asyncStorageToken: TokenStorage = {
  async getToken() {
    try {
      // Only import async-storage if this storage is used
      const AsyncStorage = require('@react-native-async-storage/async-storage').default;
      return await AsyncStorage.getItem(TOKEN_KEY);
    } catch {
      console.warn('ApiKit: @react-native-async-storage/async-storage not installed. Please install it: npm install @react-native-async-storage/async-storage');
      return null;
    }
  },
  async setToken(token: string) {
    try {
      const AsyncStorage = require('@react-native-async-storage/async-storage').default;
      return await AsyncStorage.setItem(TOKEN_KEY, token);
    } catch {
      console.warn('ApiKit: @react-native-async-storage/async-storage not installed. Please install it: npm install @react-native-async-storage/async-storage');
      return;
    }
  },
  async removeToken() {
    try {
      const AsyncStorage = require('@react-native-async-storage/async-storage').default;
      return await AsyncStorage.removeItem(TOKEN_KEY);
    } catch {
      console.warn('ApiKit: @react-native-async-storage/async-storage not installed. Please install it: npm install @react-native-async-storage/async-storage');
      return;
    }
  },
};

export const asyncStorage: KeyValueStorage = {
  async getItem(key) {
    try { return await require('@react-native-async-storage/async-storage').default.getItem(key); } catch { return null; }
  },
  async setItem(key, value) {
    try { await require('@react-native-async-storage/async-storage').default.setItem(key, value); } catch { /* unavailable storage */ }
  },
  async removeItem(key) {
    try { await require('@react-native-async-storage/async-storage').default.removeItem(key); } catch { /* unavailable storage */ }
  },
};

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

/**
 * Creates a bounded O(1) LRU in-memory cache with TTL expiration.
 * Prevents unbounded memory growth in long-running mobile sessions.
 */
export function createMemoryCache(maxEntries: number = 200): ApiCache {
  const limit = Math.max(1, maxEntries);
  const store = new Map<string, CacheEntry<any>>();

  return {
    get<T = any>(key: string): T | undefined {
      const entry = store.get(key);
      if (!entry) return undefined;
      if (entry.expiresAt < Date.now()) {
        store.delete(key);
        return undefined;
      }
      // Refresh LRU position
      store.delete(key);
      store.set(key, entry);
      return entry.value;
    },
    set<T = any>(key: string, value: T, ttlMs: number = 60000) {
      if (store.has(key)) {
        store.delete(key);
      } else if (store.size >= limit) {
        const oldestKey = store.keys().next().value;
        if (oldestKey !== undefined) store.delete(oldestKey);
      }
      store.set(key, { value, expiresAt: Date.now() + ttlMs });
    },
    clear(key?: string) {
      if (key) {
        store.delete(key);
      } else {
        store.clear();
      }
    },
  };
}

export const memoryCache: ApiCache = createMemoryCache(200);
