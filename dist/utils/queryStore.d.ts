import { QueryEntry } from '../types';
type QueryListener = () => void;
declare class QueryStore {
    private entries;
    private listeners;
    private globalListeners;
    private maxEntries;
    setMaxEntries(max: number): void;
    get<T = any>(key: string): QueryEntry<T> | undefined;
    set<T = any>(key: string, data: T, options?: {
        tags?: string[];
        cacheTimeMs?: number;
    }): QueryEntry<T>;
    update<T = any>(key: string, updater: T | ((prev: T | undefined) => T), options?: {
        tags?: string[];
        cacheTimeMs?: number;
    }): T;
    remove(key: string): void;
    subscribe(key: string, listener: QueryListener): () => void;
    subscribeInvalidations(listener: (event: {
        type: 'invalidate';
        tags?: string[];
        keyPrefix?: string;
    }) => void): () => void;
    /**
     * Marks matching queries stale (by tag list, URL/key prefix, or all queries when omitted)
     * and triggers background revalidation on mounted subscribers.
     */
    invalidate(target?: string | string[] | {
        tags?: string[];
        keyPrefix?: string;
    }): void;
    clear(): void;
    private emitKey;
}
export declare const queryStore: QueryStore;
/** Builds a deterministic cache key for `useQuery`, `prefetchQuery`, and `setQueryData`. */
export declare function buildQueryKey(url: string, params?: Record<string, unknown>, namespace?: string): string;
/**
 * Invalidates cached SWR queries by tag(s), URL prefix, or all queries when called with no arguments.
 * Mounted `useQuery` hooks matching the invalidation target revalidate automatically.
 */
export declare function invalidateQueries(target?: string | string[] | {
    tags?: string[];
    keyPrefix?: string;
}): void;
/**
 * Synchronously updates or seeds cached query data (ideal for optimistic UI updates).
 * Returns the previous value so callers can roll back on error.
 */
export declare function setQueryData<T = any>(keyOrUrl: string, updater: T | ((prev: T | undefined) => T), options?: {
    params?: Record<string, unknown>;
    namespace?: string;
    tags?: string[];
    cacheTimeMs?: number;
}): T | undefined;
export declare function getQueryData<T = any>(keyOrUrl: string, options?: {
    params?: Record<string, unknown>;
    namespace?: string;
}): T | undefined;
export {};
