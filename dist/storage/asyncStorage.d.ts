import { ApiCache, KeyValueStorage, TokenStorage } from '../types';
export declare const asyncStorageToken: TokenStorage;
export declare const asyncStorage: KeyValueStorage;
/**
 * Creates a bounded O(1) LRU in-memory cache with TTL expiration.
 * Prevents unbounded memory growth in long-running mobile sessions.
 */
export declare function createMemoryCache(maxEntries?: number): ApiCache;
export declare const memoryCache: ApiCache;
