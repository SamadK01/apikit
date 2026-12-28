import { useCallback, useEffect, useRef, useState } from 'react';
import { apiClient } from '../plainApiClient';
import {
  ApiError,
  UseMutationEndpointConfig,
  UseMutationOptions,
  UseMutationReturn,
} from '../types';
import { invalidateQueries } from '../utils/queryStore';

type MutationResult<TData> = { data: TData | null; error: ApiError | null; status?: number; raw?: any };
type MutationFn<TData, TVariables> = (variables: TVariables) => Promise<MutationResult<TData> | TData>;

function isApiResultShape<T>(value: any): value is MutationResult<T> {
  return Boolean(value && typeof value === 'object' && 'data' in value && 'error' in value);
}

/**
 * Mutation hook with optimistic update lifecycle (`onMutate` -> rollback in `onError`),
 * automatic tag-based SWR query invalidation (`invalidateTags`), and offline-queue support.
 */
export function useMutation<TData = any, TVariables = void, TContext = unknown>(
  target: MutationFn<TData, TVariables> | UseMutationEndpointConfig<TData, TVariables>,
  options: UseMutationOptions<TData, TVariables, TContext> = {},
): UseMutationReturn<TData, TVariables> {
  const [data, setData] = useState<TData | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [isPending, setIsPending] = useState<boolean>(false);
  const [isSuccess, setIsSuccess] = useState<boolean>(false);
  const [isError, setIsError] = useState<boolean>(false);

  const mountedRef = useRef(true);
  const mutationIdRef = useRef(0);
  const targetRef = useRef(target);
  const optionsRef = useRef(options);
  targetRef.current = target;
  optionsRef.current = options;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const mutateAsync = useCallback(async (variables: TVariables): Promise<MutationResult<TData>> => {
    const id = ++mutationIdRef.current;
    if (mountedRef.current) {
      setIsPending(true);
      setError(null);
      setIsSuccess(false);
      setIsError(false);
    }

    let context: TContext | undefined;
    try {
      if (optionsRef.current.onMutate) {
        context = await optionsRef.current.onMutate(variables);
      }

      const activeTarget = targetRef.current;
      let result: MutationResult<TData>;

      if (typeof activeTarget === 'function') {
        const raw = await activeTarget(variables);
        result = isApiResultShape<TData>(raw) ? raw : { data: raw as TData, error: null };
      } else {
        const client = activeTarget.client || apiClient;
        const url = typeof activeTarget.url === 'function' ? activeTarget.url(variables) : activeTarget.url;
        const reqCfg = typeof activeTarget.config === 'function' ? activeTarget.config(variables) : activeTarget.config;
        const method = activeTarget.method || 'POST';
        result = await client.request<TData>({
          ...reqCfg,
          url,
          method,
          data: method === 'DELETE' ? undefined : variables,
          schema: activeTarget.schema ?? reqCfg?.schema,
        });
      }

      if (result.error) {
        if (mountedRef.current && id === mutationIdRef.current) {
          setError(result.error);
          setIsError(true);
          setIsSuccess(false);
          setIsPending(false);
        }
        await optionsRef.current.onError?.(result.error, variables, context);
        await optionsRef.current.onSettled?.(null, result.error, variables, context);
        return result;
      }

      if (mountedRef.current && id === mutationIdRef.current) {
        setData(result.data);
        setError(null);
        setIsSuccess(true);
        setIsError(false);
        setIsPending(false);
      }

      const tagsOpt = optionsRef.current.invalidateTags;
      if (tagsOpt) {
        const resolved = typeof tagsOpt === 'function' ? tagsOpt(result.data as TData, variables) : tagsOpt;
        invalidateQueries(resolved);
      }

      await optionsRef.current.onSuccess?.(result.data as TData, variables, context);
      await optionsRef.current.onSettled?.(result.data, null, variables, context);
      return result;
    } catch (err: any) {
      const apiError: ApiError = {
        message: err?.message || 'Mutation failed',
        status: err?.status,
        details: err?.details,
        rawError: err,
      };
      if (mountedRef.current && id === mutationIdRef.current) {
        setError(apiError);
        setIsError(true);
        setIsSuccess(false);
        setIsPending(false);
      }
      await optionsRef.current.onError?.(apiError, variables, context);
      await optionsRef.current.onSettled?.(null, apiError, variables, context);
      return { data: null, error: apiError };
    }
  }, []);

  const mutate = useCallback((variables: TVariables) => {
    void mutateAsync(variables);
  }, [mutateAsync]);

  const reset = useCallback(() => {
    mutationIdRef.current += 1;
    if (!mountedRef.current) return;
    setData(null);
    setError(null);
    setIsPending(false);
    setIsSuccess(false);
    setIsError(false);
  }, []);

  return {
    data,
    error,
    isPending,
    loading: isPending,
    isSuccess,
    isError,
    mutate,
    mutateAsync,
    reset,
  };
}
