import { ApiEngine, ApiKitConfig, UseApiReturn, UsePaginatedApiOptions, UsePaginatedApiReturn } from '../types';
/**
 * Internal shared hook implementation used by both global `useApi` and `createApiClient().useApi`.
 * Guarantees referentially stable request methods (`get`, `post`, `put`, `patch`, `del`, `reset`),
 * proper per-request cancellation, stale-request protection, and React 18/19 Strict Mode safety.
 */
export declare function useApiWithClient<T = any>(customConfig?: ApiKitConfig, customEngine?: ApiEngine): UseApiReturn<T>;
export declare function useApi<T = any>(): UseApiReturn<T>;
/** Infinite pagination for offset/page APIs and cursor APIs. */
export declare function usePaginatedApi<T = any>(url: string, options?: UsePaginatedApiOptions<T>): UsePaginatedApiReturn<T>;
