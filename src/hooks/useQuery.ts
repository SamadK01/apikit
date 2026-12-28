import { useCallback, useEffect, useRef, useState } from 'react';
import { getApiKitConfig } from '../config';
import { apiClient } from '../plainApiClient';
import { ApiError, UseQueryOptions, UseQueryReturn } from '../types';
import { buildQueryKey, queryStore } from '../utils/queryStore';

/**
 * Prefetches a GET endpoint into the in-memory SWR query store so subsequent
 * `useQuery` renders display data instantaneously.
 */
export async function prefetchQuery<T = any>(
  url: string,
  options: Pick<UseQueryOptions<T>, 'params' | 'staleTime' | 'cacheTime' | 'tags' | 'schema' | 'config' | 'client'> = {},
): Promise<{ data: T | null; error: ApiError | null; status?: number; raw?: any }> {
  const apiConfig = getApiKitConfig();
  const key = buildQueryKey(url, options.params, apiConfig.cacheNamespace);
  const existing = queryStore.get<T>(key);
  const staleTime = options.staleTime ?? 0;

  if (existing && staleTime > 0 && Date.now() - existing.updatedAt < staleTime) {
    return { data: existing.data, error: null, status: 200 };
  }

  const client = options.client || apiClient;
  const result = await client.get<T>(url, {
    ...options.config,
    params: options.params,
    schema: options.schema ?? options.config?.schema,
  });

  if (!result.error && result.data !== null) {
    queryStore.set<T>(key, result.data, {
      tags: options.tags,
      cacheTimeMs: options.cacheTime,
    });
  }
  return result;
}

/**
 * Declarative Stale-While-Revalidate (SWR) data-fetching hook with instant cache hits,
 * background revalidation, tag-based invalidation, optimistic local updates, focus/reconnect
 * revalidation, polling, Standard Schema validation, and automatic abort on unmount.
 */
export function useQuery<T = any>(
  url: string | null | undefined,
  options: UseQueryOptions<T> = {},
): UseQueryReturn<T> {
  const {
    params,
    enabled = true,
    staleTime = 0,
    cacheTime = 5 * 60 * 1000,
    tags,
    initialData,
    keepPreviousData = false,
    revalidateOnFocus = true,
    revalidateOnReconnect = true,
    refetchInterval,
    schema,
    config,
    client,
    onSuccess,
    onError,
  } = options;

  const apiConfig = getApiKitConfig();
  const queryKey = url ? buildQueryKey(url, params, apiConfig.cacheNamespace) : '';
  const initialEntry = queryKey ? queryStore.get<T>(queryKey) : undefined;

  const [data, setData] = useState<T | null>(() => {
    if (initialEntry) return initialEntry.data;
    return initialData !== undefined ? initialData : null;
  });
  const [error, setError] = useState<ApiError | null>(null);
  const [isValidating, setIsValidating] = useState<boolean>(false);
  const [updatedAt, setUpdatedAt] = useState<number | null>(() => initialEntry?.updatedAt ?? null);

  const mountedRef = useRef(true);
  const requestIdRef = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);
  const queryKeyRef = useRef(queryKey);
  const urlRef = useRef(url);
  const optionsRef = useRef(options);
  optionsRef.current = options;
  queryKeyRef.current = queryKey;
  urlRef.current = url;

  // Keep refs for callbacks & volatile objects
  const paramsRef = useRef(params);
  paramsRef.current = params;
  const tagsRef = useRef(tags);
  tagsRef.current = tags;
  const schemaRef = useRef(schema);
  schemaRef.current = schema;
  const configRef = useRef(config);
  configRef.current = config;
  const clientRef = useRef(client);
  clientRef.current = client;
  const onSuccessRef = useRef(onSuccess);
  onSuccessRef.current = onSuccess;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const fetchQuery = useCallback(async (force = false) => {
    const activeUrl = urlRef.current;
    const activeKey = queryKeyRef.current;
    if (!activeUrl || !activeKey) {
      return { data: null, error: null };
    }

    const cached = queryStore.get<T>(activeKey);
    const activeStaleTime = optionsRef.current.staleTime ?? 0;
    if (!force && cached && activeStaleTime > 0 && Date.now() - cached.updatedAt < activeStaleTime) {
      if (mountedRef.current) {
        setData(cached.data);
        setUpdatedAt(cached.updatedAt);
        setError(null);
      }
      return { data: cached.data, error: null, status: 200 };
    }

    controllerRef.current?.abort();
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    controllerRef.current = controller;
    const reqId = ++requestIdRef.current;

    if (mountedRef.current) {
      setIsValidating(true);
      setError(null);
    }

    const activeClient = clientRef.current || apiClient;
    const result = await activeClient.get<T>(activeUrl, {
      ...configRef.current,
      params: paramsRef.current,
      schema: schemaRef.current ?? configRef.current?.schema,
      signal: configRef.current?.signal || controller?.signal,
    });

    if (controllerRef.current === controller) {
      controllerRef.current = null;
    }

    if (!mountedRef.current || reqId !== requestIdRef.current) {
      return result;
    }

    if (result.error) {
      // Ignore abort noise triggered by unmount or newer query key
      if (result.error.message !== 'Request cancelled') {
        setError(result.error);
        onErrorRef.current?.(result.error);
      }
      setIsValidating(false);
      return result;
    }

    if (result.data !== null) {
      const saved = queryStore.set<T>(activeKey, result.data, {
        tags: tagsRef.current,
        cacheTimeMs: optionsRef.current.cacheTime ?? 5 * 60 * 1000,
      });
      setData(saved.data);
      setUpdatedAt(saved.updatedAt);
      onSuccessRef.current?.(saved.data);
    } else {
      setData(null);
      setUpdatedAt(Date.now());
    }
    setError(null);
    setIsValidating(false);
    return result;
  }, []);

  // Sync with store & trigger initial/key-change fetch (React 18/19 Strict Mode safe)
  useEffect(() => {
    mountedRef.current = true;

    if (!queryKey || !enabled) {
      if (!keepPreviousData && !queryKey) {
        setData(initialData !== undefined ? initialData : null);
        setUpdatedAt(null);
      }
      setIsValidating(false);
      return () => {
        mountedRef.current = false;
        controllerRef.current?.abort();
        controllerRef.current = null;
      };
    }

    const existing = queryStore.get<T>(queryKey);
    if (existing) {
      setData(existing.data);
      setUpdatedAt(existing.updatedAt);
    } else if (!keepPreviousData) {
      setData(initialData !== undefined ? initialData : null);
      setUpdatedAt(null);
    }

    const unsubKey = queryStore.subscribe(queryKey, () => {
      if (!mountedRef.current) return;
      const latest = queryStore.get<T>(queryKey);
      if (latest) {
        setData(latest.data);
        setUpdatedAt(latest.updatedAt);
      }
    });

    const unsubInv = queryStore.subscribeInvalidations(event => {
      if (!mountedRef.current || optionsRef.current.enabled === false) return;
      const activeTags = tagsRef.current || [];
      const matchAll = !event.tags && !event.keyPrefix;
      const matchTag = Boolean(event.tags && event.tags.some(tag => activeTags.includes(tag)));
      const matchPrefix = Boolean(event.keyPrefix && (queryKey.includes(event.keyPrefix) || (urlRef.current && urlRef.current.startsWith(event.keyPrefix))));
      if (matchAll || matchTag || matchPrefix) {
        void fetchQuery(true);
      }
    });

    const unsubFocus = revalidateOnFocus && apiConfig.subscribeFocus
      ? apiConfig.subscribeFocus(() => {
          if (mountedRef.current) void fetchQuery(false);
        })
      : undefined;

    const unsubOnline = revalidateOnReconnect && apiConfig.subscribeOnline
      ? apiConfig.subscribeOnline(() => {
          if (mountedRef.current) void fetchQuery(true);
        })
      : undefined;

    let intervalId: ReturnType<typeof setInterval> | undefined;
    if (refetchInterval && refetchInterval > 0) {
      intervalId = setInterval(() => {
        if (mountedRef.current) void fetchQuery(true);
      }, refetchInterval);
    }

    void fetchQuery(false);

    return () => {
      mountedRef.current = false;
      unsubKey();
      unsubInv();
      unsubFocus?.();
      unsubOnline?.();
      if (intervalId) clearInterval(intervalId);
      controllerRef.current?.abort();
      controllerRef.current = null;
    };
  }, [enabled, fetchQuery, keepPreviousData, queryKey, refetchInterval, revalidateOnFocus, revalidateOnReconnect, staleTime, cacheTime]);

  const refetch = useCallback(() => fetchQuery(true), [fetchQuery]);

  const mutateData = useCallback((updater: T | ((prev: T | null) => T)) => {
    const activeKey = queryKeyRef.current;
    if (!activeKey) return;
    const current = queryStore.get<T>(activeKey)?.data ?? null;
    const next = typeof updater === 'function' ? (updater as (prev: T | null) => T)(current) : updater;
    const saved = queryStore.set<T>(activeKey, next, {
      tags: tagsRef.current,
      cacheTimeMs: optionsRef.current.cacheTime ?? 5 * 60 * 1000,
    });
    if (mountedRef.current) {
      setData(saved.data);
      setUpdatedAt(saved.updatedAt);
    }
  }, []);

  const isStale = updatedAt === null ? true : staleTime <= 0 ? true : Date.now() - updatedAt >= staleTime;
  const isLoading = isValidating && data === null;

  return {
    data,
    error,
    isLoading,
    isValidating,
    isStale,
    updatedAt,
    refetch,
    mutateData,
  };
}
