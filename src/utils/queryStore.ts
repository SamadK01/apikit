import { QueryEntry } from '../types';

type QueryListener = () => void;

const DEFAULT_MAX_QUERIES = 300;

class QueryStore {
  private entries = new Map<string, QueryEntry<any>>();
  private listeners = new Map<string, Set<QueryListener>>();
  private globalListeners = new Set<(event: { type: 'invalidate'; tags?: string[]; keyPrefix?: string }) => void>();
  private maxEntries = DEFAULT_MAX_QUERIES;

  setMaxEntries(max: number) {
    this.maxEntries = Math.max(10, max);
  }

  get<T = any>(key: string): QueryEntry<T> | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt > 0 && entry.expiresAt < Date.now()) {
      this.entries.delete(key);
      return undefined;
    }
    // Refresh LRU order
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry as QueryEntry<T>;
  }

  set<T = any>(key: string, data: T, options?: { tags?: string[]; cacheTimeMs?: number }): QueryEntry<T> {
    if (this.entries.has(key)) {
      this.entries.delete(key);
    } else if (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey !== undefined) this.entries.delete(oldestKey);
    }
    const existing = this.entries.get(key);
    const cacheTime = options?.cacheTimeMs ?? 5 * 60 * 1000;
    const entry: QueryEntry<T> = {
      key,
      data,
      updatedAt: Date.now(),
      expiresAt: cacheTime > 0 ? Date.now() + cacheTime : 0,
      tags: options?.tags ?? existing?.tags ?? [],
    };
    this.entries.set(key, entry);
    this.emitKey(key);
    return entry;
  }

  update<T = any>(key: string, updater: T | ((prev: T | undefined) => T), options?: { tags?: string[]; cacheTimeMs?: number }): T {
    const current = this.get<T>(key);
    const nextData = typeof updater === 'function' ? (updater as (prev: T | undefined) => T)(current?.data) : updater;
    this.set(key, nextData, {
      tags: options?.tags ?? current?.tags,
      cacheTimeMs: options?.cacheTimeMs,
    });
    return nextData;
  }

  remove(key: string) {
    if (this.entries.delete(key)) {
      this.emitKey(key);
    }
  }

  subscribe(key: string, listener: QueryListener): () => void {
    let set = this.listeners.get(key);
    if (!set) {
      set = new Set();
      this.listeners.set(key, set);
    }
    set.add(listener);
    return () => {
      set?.delete(listener);
      if (set && set.size === 0) this.listeners.delete(key);
    };
  }

  subscribeInvalidations(listener: (event: { type: 'invalidate'; tags?: string[]; keyPrefix?: string }) => void): () => void {
    this.globalListeners.add(listener);
    return () => {
      this.globalListeners.delete(listener);
    };
  }

  /**
   * Marks matching queries stale (by tag list, URL/key prefix, or all queries when omitted)
   * and triggers background revalidation on mounted subscribers.
   */
  invalidate(target?: string | string[] | { tags?: string[]; keyPrefix?: string }) {
    let tags: string[] | undefined;
    let keyPrefix: string | undefined;

    if (typeof target === 'string') {
      tags = [target];
      keyPrefix = target;
    } else if (Array.isArray(target)) {
      tags = target;
    } else if (target && typeof target === 'object') {
      tags = target.tags;
      keyPrefix = target.keyPrefix;
    }

    const matchAll = !tags && !keyPrefix;

    for (const [key, entry] of this.entries.entries()) {
      const matchesTag = Boolean(tags && tags.some(tag => entry.tags.includes(tag)));
      const matchesPrefix = Boolean(keyPrefix && (key.includes(keyPrefix) || key.startsWith(keyPrefix)));
      if (matchAll || matchesTag || matchesPrefix) {
        entry.updatedAt = 0; // Mark stale while keeping data for SWR display
      }
    }

    this.globalListeners.forEach(listener => {
      try {
        listener({ type: 'invalidate', tags, keyPrefix });
      } catch {
        // Isolate subscriber errors
      }
    });
  }

  clear() {
    this.entries.clear();
    this.listeners.forEach(set => set.forEach(l => l()));
  }

  private emitKey(key: string) {
    const set = this.listeners.get(key);
    if (!set) return;
    set.forEach(listener => {
      try { listener(); } catch { /* isolate subscriber errors */ }
    });
  }
}

export const queryStore = new QueryStore();

/** Builds a deterministic cache key for `useQuery`, `prefetchQuery`, and `setQueryData`. */
export function buildQueryKey(url: string, params?: Record<string, unknown>, namespace?: string): string {
  const sorted = Object.entries(params || {})
    .filter(([, value]) => value !== undefined && value !== null)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(typeof v === 'object' ? JSON.stringify(v) : String(v))}`)
    .join('&');
  return `${namespace || 'public'}:${url}${sorted ? (url.includes('?') ? '&' : '?') + sorted : ''}`;
}

/**
 * Invalidates cached SWR queries by tag(s), URL prefix, or all queries when called with no arguments.
 * Mounted `useQuery` hooks matching the invalidation target revalidate automatically.
 */
export function invalidateQueries(target?: string | string[] | { tags?: string[]; keyPrefix?: string }): void {
  queryStore.invalidate(target);
}

/**
 * Synchronously updates or seeds cached query data (ideal for optimistic UI updates).
 * Returns the previous value so callers can roll back on error.
 */
export function setQueryData<T = any>(
  keyOrUrl: string,
  updater: T | ((prev: T | undefined) => T),
  options?: { params?: Record<string, unknown>; namespace?: string; tags?: string[]; cacheTimeMs?: number },
): T | undefined {
  const key = keyOrUrl.includes(':') && !keyOrUrl.startsWith('http://') && !keyOrUrl.startsWith('https://')
    ? keyOrUrl
    : buildQueryKey(keyOrUrl, options?.params, options?.namespace);
  const previous = queryStore.get<T>(key)?.data;
  queryStore.update<T>(key, updater, { tags: options?.tags, cacheTimeMs: options?.cacheTimeMs });
  return previous;
}

export function getQueryData<T = any>(
  keyOrUrl: string,
  options?: { params?: Record<string, unknown>; namespace?: string },
): T | undefined {
  const key = keyOrUrl.includes(':') && !keyOrUrl.startsWith('http://') && !keyOrUrl.startsWith('https://')
    ? keyOrUrl
    : buildQueryKey(keyOrUrl, options?.params, options?.namespace);
  return queryStore.get<T>(key)?.data;
}
