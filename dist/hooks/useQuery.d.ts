import { ApiError, UseQueryOptions, UseQueryReturn } from '../types';
/**
 * Prefetches a GET endpoint into the in-memory SWR query store so subsequent
 * `useQuery` renders display data instantaneously.
 */
export declare function prefetchQuery<T = any>(url: string, options?: Pick<UseQueryOptions<T>, 'params' | 'staleTime' | 'cacheTime' | 'tags' | 'schema' | 'config' | 'client'>): Promise<{
    data: T | null;
    error: ApiError | null;
    status?: number;
    raw?: any;
}>;
/**
 * Declarative Stale-While-Revalidate (SWR) data-fetching hook with instant cache hits,
 * background revalidation, tag-based invalidation, optimistic local updates, focus/reconnect
 * revalidation, polling, Standard Schema validation, and automatic abort on unmount.
 */
export declare function useQuery<T = any>(url: string | null | undefined, options?: UseQueryOptions<T>): UseQueryReturn<T>;
