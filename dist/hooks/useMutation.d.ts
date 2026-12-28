import { ApiError, UseMutationEndpointConfig, UseMutationOptions, UseMutationReturn } from '../types';
type MutationResult<TData> = {
    data: TData | null;
    error: ApiError | null;
    status?: number;
    raw?: any;
};
type MutationFn<TData, TVariables> = (variables: TVariables) => Promise<MutationResult<TData> | TData>;
/**
 * Mutation hook with optimistic update lifecycle (`onMutate` -> rollback in `onError`),
 * automatic tag-based SWR query invalidation (`invalidateTags`), and offline-queue support.
 */
export declare function useMutation<TData = any, TVariables = void, TContext = unknown>(target: MutationFn<TData, TVariables> | UseMutationEndpointConfig<TData, TVariables>, options?: UseMutationOptions<TData, TVariables, TContext>): UseMutationReturn<TData, TVariables>;
export {};
