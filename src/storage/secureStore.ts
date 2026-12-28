import { KeyValueStorage, TokenStorage } from '../types';

const TOKEN_KEY = 'apikit_token';

export const secureStoreToken: TokenStorage = {
  async getToken() {
    try {
      // Keep `require` directly inside try/catch so Metro treats expo-secure-store as optional.
      const SecureStore = require('expo-secure-store');
      return await SecureStore.getItemAsync(TOKEN_KEY);
    } catch {
      console.warn('ApiKit: expo-secure-store not installed. Please install it: npx expo install expo-secure-store');
      return null;
    }
  },
  async setToken(token: string) {
    try {
      const SecureStore = require('expo-secure-store');
      await SecureStore.setItemAsync(TOKEN_KEY, token);
    } catch {
      console.warn('ApiKit: expo-secure-store not installed. Please install it: npx expo install expo-secure-store');
    }
  },
  async removeToken() {
    try {
      const SecureStore = require('expo-secure-store');
      await SecureStore.deleteItemAsync(TOKEN_KEY);
    } catch {
      console.warn('ApiKit: expo-secure-store not installed. Please install it: npx expo install expo-secure-store');
    }
  },
};

export const secureStore: KeyValueStorage = {
  async getItem(key) {
    try { return await require('expo-secure-store').getItemAsync(key); } catch { return null; }
  },
  async setItem(key, value) {
    try { await require('expo-secure-store').setItemAsync(key, value); } catch { /* unavailable storage */ }
  },
  async removeItem(key) {
    try { await require('expo-secure-store').deleteItemAsync(key); } catch { /* unavailable storage */ }
  },
};
