export type ApiMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export interface UploadProgress {
    loaded: number;
    total: number;
    percent: number;
}
export interface StandardSchemaV1Issue {
    readonly message: string;
    readonly path?: ReadonlyArray<PropertyKey | {
        readonly key: PropertyKey;
    }>;
}
export type StandardSchemaV1Result<Output> = {
    readonly value: Output;
    readonly issues?: undefined;
} | {
    readonly issues: ReadonlyArray<StandardSchemaV1Issue>;
};
export interface StandardSchemaV1<Input = unknown, Output = Input> {
    readonly '~standard': {
        readonly version: 1;
        readonly vendor: string;
        readonly validate: (value: unknown) => StandardSchemaV1Result<Output> | Promise<StandardSchemaV1Result<Output>>;
        readonly types?: {
            readonly input: Input;
            readonly output: Output;
        };
    };
}
export type SchemaValidator<T = any> = StandardSchemaV1<any, T> | {
    parse?: (data: unknown) => T;
    safeParse?: (data: unknown) => {
        success: true;
        data: T;
    } | {
        success: false;
        error: any;
    };
};
export type InferSchemaOutput<S> = S extends StandardSchemaV1<any, infer O> ? O : S extends {
    safeParse: (data: unknown) => {
        success: true;
        data: infer O;
    } | {
        success: false;
        error: any;
    };
} ? O : S extends {
    parse: (data: unknown) => infer O;
} ? O : unknown;
export interface ApiRequestConfig {
    url: string;
    method?: ApiMethod;
    data?: any;
    params?: Record<string, any>;
    headers?: Record<string, string>;
    timeout?: number;
    signal?: AbortSignal;
    retry?: number;
    retryAfter429?: boolean;
    skipToken?: boolean;
    schema?: SchemaValidator<any>;
    cacheTtlMs?: number;
    skipCache?: boolean;
    /** Set false to opt out of default in-flight GET de-duplication. */
    dedupe?: boolean;
    onUploadProgress?: (progress: UploadProgress) => void;
    offlineQueue?: boolean;
    idempotencyKey?: string;
    retryUnsafe?: boolean;
}
export interface ApiResponse<T = any> {
    data: T;
    status: number;
    headers: Record<string, string>;
    raw: Response | any;
}
export interface ApiError {
    message: string;
    status?: number;
    details?: any;
    isNetworkError?: boolean;
    isTimeout?: boolean;
    isUnauthorized?: boolean;
    isRateLimited?: boolean;
    retryAfterMs?: number;
    rawError?: any;
}
export interface ApiEngine {
    request<T = any>(config: ApiRequestConfig): Promise<ApiResponse<T>>;
    cancel?(requestId: string): void;
}
export interface TokenStorage {
    getToken(): Promise<string | null>;
    setToken(token: string): Promise<void>;
    removeToken(): Promise<void>;
}
/** A small key/value store used by the offline queue. */
export interface KeyValueStorage {
    getItem(key: string): Promise<string | null> | string | null;
    setItem(key: string, value: string): Promise<void> | void;
    removeItem(key: string): Promise<void> | void;
}
export interface UseApiState<T = any> {
    loading: boolean;
    error: ApiError | null;
    data: T | null;
}
export interface CancelableRequest<T = any> {
    promise: Promise<{
        data: T | null;
        error: ApiError | null;
        status?: number;
        raw?: any;
    }>;
    cancel: () => void;
}
export interface UseApiReturn<T = any> extends UseApiState<T> {
    get: (url: string, config?: Partial<ApiRequestConfig>) => CancelableRequest<T>;
    post: (url: string, data?: any, config?: Partial<ApiRequestConfig>) => CancelableRequest<T>;
    put: (url: string, data?: any, config?: Partial<ApiRequestConfig>) => CancelableRequest<T>;
    patch: (url: string, data?: any, config?: Partial<ApiRequestConfig>) => CancelableRequest<T>;
    del: (url: string, config?: Partial<ApiRequestConfig>) => CancelableRequest<T>;
    reset: () => void;
}
export interface ApiCache {
    get<T = any>(key: string): Promise<T | undefined> | T | undefined;
    set<T = any>(key: string, value: T, ttlMs?: number): Promise<void> | void;
    clear?(key?: string): Promise<void> | void;
}
export interface ApiKitConfig {
    baseUrl?: string;
    engine?: 'fetch' | 'axios' | ApiEngine;
    tokenStorage?: TokenStorage;
    onUnauthorized?: () => void;
    refreshToken?: () => Promise<string | null>;
    onTokenRefreshFailed?: () => void;
    retry?: number;
    retryAfter429?: boolean;
    maxRetryDelay?: number;
    timeout?: number;
    headers?: Record<string, string>;
    debug?: boolean;
    onRequest?: (config: ApiRequestConfig) => Promise<ApiRequestConfig> | ApiRequestConfig;
    onResponse?: (response: ApiResponse) => Promise<ApiResponse> | ApiResponse;
    onError?: (error: ApiError) => Promise<ApiError> | ApiError;
    cache?: ApiCache;
    /** Persistence used only for queued offline mutations. */
    offlineStorage?: KeyValueStorage;
    /** Prefix cache entries by user/account to prevent cross-account reads. */
    cacheNamespace?: string;
    offlineMaxRetries?: number;
    /** Defaults to true. Set false to disable in-flight GET de-duplication globally. */
    dedupe?: boolean;
    /** Optional custom fetch implementation for streaming (e.g. `fetch` from `expo/fetch`). */
    streamFetch?: typeof fetch;
    /** Optional app-focus subscription (e.g. React Native `AppState`) used by `useQuery` focus revalidation. */
    subscribeFocus?: (onFocus: () => void) => () => void;
    /** Optional network-reconnect subscription (e.g. NetInfo) used by `useQuery` reconnect revalidation. */
    subscribeOnline?: (onOnline: () => void) => () => void;
}
export type PaginationMode = 'offset' | 'cursor';
export interface PaginationResult<T> {
    items: T[];
    /** Set this to false explicitly when the server has no further page. */
    hasMore?: boolean;
    /** Cursor to send with the next cursor-based request. */
    nextCursor?: string | number | null;
}
export interface UsePaginatedApiOptions<T> {
    mode?: PaginationMode;
    pageSize?: number;
    initialPage?: number;
    initialCursor?: string | number | null;
    params?: Record<string, unknown>;
    pageParamName?: string;
    cursorParamName?: string;
    pageSizeParamName?: string;
    config?: Partial<ApiRequestConfig>;
    /** Maps any API response shape to the standard pagination shape. */
    getPage?: (response: unknown) => PaginationResult<T>;
}
export interface UsePaginatedApiReturn<T> {
    data: T[];
    error: ApiError | null;
    hasMore: boolean;
    isLoading: boolean;
    isLoadingMore: boolean;
    isRefreshing: boolean;
    page: number;
    nextCursor: string | number | null;
    loadMore: () => Promise<void>;
    refresh: () => Promise<void>;
    reset: () => void;
    /** Backward-compatible alias for `loadMore`. */
    nextPage: () => Promise<void>;
}
export type AiStreamMode = 'auto' | 'sse' | 'text' | 'openai' | 'responses' | 'anthropic' | 'gemini' | 'vercel' | 'ndjson';
export type AiStreamTransport = 'auto' | 'fetch' | 'xhr';
export interface AiStreamUsage {
    inputTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
    reasoningTokens?: number;
}
export interface AiStreamToolCallDelta {
    index?: number;
    id?: string;
    name?: string;
    argumentsDelta?: string;
}
export interface AiStreamToolCall {
    index: number;
    id?: string;
    name: string;
    arguments: string;
    parsedArguments?: unknown;
}
export interface AiStreamEvent {
    type: 'text' | 'reasoning' | 'tool_call' | 'usage' | 'done' | 'raw';
    text?: string;
    reasoning?: string;
    toolCall?: AiStreamToolCallDelta;
    usage?: AiStreamUsage;
    raw?: unknown;
}
export interface AiStreamMetrics {
    /** Time to first token in milliseconds (null until first token arrives). */
    ttftMs: number | null;
    /** Total elapsed streaming duration in milliseconds. */
    durationMs: number;
    /** Observed output throughput in tokens/second. */
    tokensPerSecond: number;
}
export interface AiStreamConfig<T = any> {
    method?: 'GET' | 'POST';
    headers?: Record<string, string>;
    body?: any;
    mode?: AiStreamMode;
    /** Transport strategy: 'auto' prefers native fetch ReadableStream (e.g. expo/fetch, Web) and falls back to XHR on classic RN. */
    transport?: AiStreamTransport;
    /** Optional custom fetch implementation (e.g. `import { fetch } from 'expo/fetch'`). */
    fetch?: typeof fetch;
    /** Skip bearer token header injection for this stream request. */
    skipToken?: boolean;
    /** Batch UI state updates to avoid JS-thread jank on fast streams. Default: 32ms (~30fps). Set 0 for immediate updates. */
    throttleMs?: number;
    /** Enable real-time partial JSON parsing into `data` as tokens stream in. Automatically enabled when `schema` is provided. */
    parseJson?: boolean;
    /** Optional schema (Standard Schema v1, Zod, Yup, Valibot, ArkType) to validate streamed structured JSON output on completion. */
    schema?: SchemaValidator<T>;
    onToken?: (token: string, accumulated: string) => void;
    /** Called when thinking/reasoning tokens arrive (OpenAI o-series/Responses, Anthropic Extended Thinking, DeepSeek-R1, Gemini). */
    onReasoning?: (delta: string, accumulatedReasoning: string) => void;
    /** Called incrementally with repaired partial JSON objects while streaming structured outputs. */
    onPartialData?: (partial: Partial<T>) => void;
    /** Called whenever a streamed tool call delta is received. */
    onToolCall?: (toolCalls: AiStreamToolCall[]) => void;
    /** Called whenever provider token usage metadata arrives. */
    onUsage?: (usage: AiStreamUsage) => void;
    /** Called for every normalized low-level stream event. */
    onEvent?: (event: AiStreamEvent) => void;
    onComplete?: (accumulated: string, meta?: {
        reasoning: string;
        data: T | null;
        toolCalls: AiStreamToolCall[];
        usage: AiStreamUsage | null;
        metrics: AiStreamMetrics;
    }) => void;
    onError?: (error: ApiError) => void;
    signal?: AbortSignal;
}
export interface UseAiStreamReturn<T = string> {
    text: string;
    /** Accumulated thinking/reasoning tokens separated from main assistant text. */
    reasoning: string;
    /** Incrementally parsed partial JSON during streaming and validated object on completion (when `parseJson` or `schema` is set). */
    data: T | null;
    /** Accumulated tool calls streamed during the response. */
    toolCalls: AiStreamToolCall[];
    isStreaming: boolean;
    error: ApiError | null;
    tokenCount: number;
    /** @deprecated Use tokenCount. */
    tokensCount: number;
    /** Provider-reported token usage when available in the stream. */
    usage: AiStreamUsage | null;
    /** Live streaming telemetry (TTFT, duration, tokens/sec). */
    metrics: AiStreamMetrics;
    stream: (url: string, config?: AiStreamConfig<T>) => Promise<string>;
    stop: () => void;
    reset: () => void;
}
/** Schema validators may optionally expose JSON Schema for LLM tool definitions. */
export type AgentToolSchema<T> = SchemaValidator<T> & {
    toJSONSchema?: () => Record<string, unknown>;
    jsonSchema?: Record<string, unknown>;
};
export interface AgentToolTelemetry {
    inputTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
    reasoningTokens?: number;
    requestId?: string;
    provider?: string;
    model?: string;
    latencyMs?: number;
}
export interface AgentToolOptions<TArgs, TOutput = unknown> {
    endpoint: string;
    name: string;
    description: string;
    schema: AgentToolSchema<TArgs>;
    headers?: Record<string, string>;
    /** One correction attempt is used by default when returned tool arguments are invalid. */
    maxCorrectionAttempts?: number;
    /** Optional custom ApiClient instance (e.g. from `createApiClient`). Defaults to global `apiClient`. */
    client?: Pick<ApiClientInstance, 'post'>;
    /** Optional client-side tool handler invoked automatically after arguments pass validation. */
    onExecute?: (args: TArgs) => Promise<TOutput> | TOutput;
}
export interface AgentToolResult<TArgs, TOutput = unknown> {
    data: TArgs | null;
    /** Return value of `onExecute(args)` when provided and validation succeeds. */
    output?: TOutput | null;
    error: ApiError | null;
    telemetry: AgentToolTelemetry;
    attempts: number;
    raw?: unknown;
}
export interface UseAgentToolReturn<TArgs, TOutput = unknown> {
    data: TArgs | null;
    output: TOutput | null;
    error: ApiError | null;
    isExecuting: boolean;
    telemetry: AgentToolTelemetry | null;
    execute: (input: unknown, config?: Partial<ApiRequestConfig>) => Promise<AgentToolResult<TArgs, TOutput>>;
    cancel: () => void;
    reset: () => void;
}
export interface OfflineMutation {
    id: string;
    url: string;
    method: ApiMethod;
    data?: any;
    headers?: Record<string, string>;
    timestamp: number;
    retryCount: number;
    idempotencyKey?: string;
}
export interface OfflineSyncResult {
    mutation: OfflineMutation;
    success: boolean;
    response?: any;
    error?: ApiError;
}
export interface ApiClientInstance {
    config: ApiKitConfig;
    get<T = any>(url: string, config?: Partial<ApiRequestConfig>): Promise<{
        data: T | null;
        error: ApiError | null;
        status?: number;
        raw?: any;
    }>;
    post<T = any>(url: string, data?: any, config?: Partial<ApiRequestConfig>): Promise<{
        data: T | null;
        error: ApiError | null;
        status?: number;
        raw?: any;
    }>;
    put<T = any>(url: string, data?: any, config?: Partial<ApiRequestConfig>): Promise<{
        data: T | null;
        error: ApiError | null;
        status?: number;
        raw?: any;
    }>;
    patch<T = any>(url: string, data?: any, config?: Partial<ApiRequestConfig>): Promise<{
        data: T | null;
        error: ApiError | null;
        status?: number;
        raw?: any;
    }>;
    del<T = any>(url: string, config?: Partial<ApiRequestConfig>): Promise<{
        data: T | null;
        error: ApiError | null;
        status?: number;
        raw?: any;
    }>;
    request<T = any>(config: ApiRequestConfig): Promise<{
        data: T | null;
        error: ApiError | null;
        status?: number;
        raw?: any;
    }>;
    upload<T = any>(url: string, formData: any, config?: Partial<ApiRequestConfig>): Promise<{
        data: T | null;
        error: ApiError | null;
        status?: number;
        raw?: any;
    }>;
}
/** Public name for a configured, non-React ApiKit client. */
export type ApiClient = ApiClientInstance;
export interface QueryEntry<T = any> {
    key: string;
    data: T;
    updatedAt: number;
    expiresAt: number;
    tags: string[];
}
export interface UseQueryOptions<T = any> {
    /** Query parameters appended to `url` and included in the cache key. */
    params?: Record<string, unknown>;
    /** Set `false` to pause automatic fetching (conditional queries). Default: `true`. */
    enabled?: boolean;
    /** Duration in ms before cached data is considered stale. Default: `0` (SWR always revalidates in background). */
    staleTime?: number;
    /** Duration in ms to retain unused data in the in-memory query store. Default: `300000` (5 min). */
    cacheTime?: number;
    /** Optional tags for targeted invalidation via `invalidateQueries(['users'])`. */
    tags?: string[];
    /** Seed data rendered immediately before the first network response arrives. */
    initialData?: T;
    /** Keep displaying previous `data` while `url` or `params` change (prevents UI flicker). */
    keepPreviousData?: boolean;
    /** Revalidate when app regains focus (requires `configureApiKit({ subscribeFocus })`). Default: `true`. */
    revalidateOnFocus?: boolean;
    /** Revalidate when connectivity returns (requires `configureApiKit({ subscribeOnline })`). Default: `true`. */
    revalidateOnReconnect?: boolean;
    /** Optional polling interval in milliseconds. */
    refetchInterval?: number;
    /** Standard Schema v1 / Zod / Yup / Valibot / ArkType validator. */
    schema?: SchemaValidator<T>;
    /** Extra per-request ApiRequestConfig options (headers, timeout, retry, etc.). */
    config?: Partial<ApiRequestConfig>;
    /** Optional custom ApiClient instance (e.g. from `createApiClient`). */
    client?: Pick<ApiClientInstance, 'get'>;
    onSuccess?: (data: T) => void;
    onError?: (error: ApiError) => void;
}
export interface UseQueryReturn<T = any> {
    data: T | null;
    error: ApiError | null;
    /** True only when fetching with no cached/initial data yet. */
    isLoading: boolean;
    /** True whenever any fetch (initial or background revalidation) is in flight. */
    isValidating: boolean;
    /** True when the displayed data is stale relative to `staleTime`. */
    isStale: boolean;
    /** Timestamp (ms) of the last successful data update, or `null`. */
    updatedAt: number | null;
    /** Forces an immediate network revalidation. */
    refetch: () => Promise<{
        data: T | null;
        error: ApiError | null;
        status?: number;
        raw?: any;
    }>;
    /** Optimistically updates this query's cached data locally. */
    mutateData: (updater: T | ((prev: T | null) => T)) => void;
}
export interface UseMutationEndpointConfig<TData = any, TVariables = any> {
    url: string | ((variables: TVariables) => string);
    method?: Exclude<ApiMethod, 'GET'>;
    config?: Partial<ApiRequestConfig> | ((variables: TVariables) => Partial<ApiRequestConfig>);
    client?: ApiClientInstance;
    schema?: SchemaValidator<TData>;
}
export interface UseMutationOptions<TData = any, TVariables = any, TContext = unknown> {
    /** Tags or URL prefixes to invalidate automatically when the mutation succeeds. */
    invalidateTags?: string | string[] | ((data: TData, variables: TVariables) => string | string[]);
    /** Runs immediately before the mutation; returned value is passed to `onError`/`onSettled` for optimistic rollback. */
    onMutate?: (variables: TVariables) => Promise<TContext> | TContext;
    onSuccess?: (data: TData, variables: TVariables, context: TContext | undefined) => Promise<void> | void;
    onError?: (error: ApiError, variables: TVariables, context: TContext | undefined) => Promise<void> | void;
    onSettled?: (data: TData | null, error: ApiError | null, variables: TVariables, context: TContext | undefined) => Promise<void> | void;
}
export interface UseMutationReturn<TData = any, TVariables = any> {
    data: TData | null;
    error: ApiError | null;
    isPending: boolean;
    /** Alias for `isPending`. */
    loading: boolean;
    isSuccess: boolean;
    isError: boolean;
    mutate: (variables: TVariables) => void;
    mutateAsync: (variables: TVariables) => Promise<{
        data: TData | null;
        error: ApiError | null;
        status?: number;
        raw?: any;
    }>;
    reset: () => void;
}
export interface UseOfflineQueueReturn {
    pending: OfflineMutation[];
    pendingCount: number;
    isSyncing: boolean;
    lastResults: OfflineSyncResult[];
    sync: (client?: Pick<ApiClientInstance, 'request'>) => Promise<OfflineSyncResult[]>;
    remove: (id: string) => Promise<void>;
    clear: () => Promise<void>;
}
export type AiChatRole = 'system' | 'user' | 'assistant' | 'tool';
export type AiChatPreset = 'openai' | 'responses' | 'anthropic' | 'gemini' | 'ollama' | 'custom';
export interface AiChatMessage<TData = any> {
    id: string;
    role: AiChatRole;
    content: string;
    reasoning?: string;
    toolCalls?: AiStreamToolCall[];
    toolCallId?: string;
    toolName?: string;
    data?: TData | null;
    usage?: AiStreamUsage | null;
    createdAt: number;
}
export type AiChatToolHandler<TArgs = any, TResult = any> = (args: TArgs, call: AiStreamToolCall) => Promise<TResult> | TResult;
export interface UseAiChatOptions<TData = any> {
    /** Streaming endpoint URL (relative to `baseUrl` or absolute). */
    endpoint: string;
    /** Model name included in preset request payloads (e.g. `'gpt-4o-mini'`, `'claude-sonnet-4-5'`, `'gemini-2.5-flash'`). */
    model?: string;
    /** Optional system prompt prepended to provider payloads. */
    systemPrompt?: string;
    /** Request body builder preset. Default: `'openai'`. */
    preset?: AiChatPreset;
    /** Wire parsing mode passed to the streaming engine. Default: `'openai'` (auto-parses OpenAI, Responses, Anthropic, Gemini, Vercel, NDJSON). */
    mode?: AiStreamMode;
    /** Initial conversation history. */
    initialMessages?: AiChatMessage<TData>[];
    /** Optional persistence key (used together with `storage`, e.g. `mmkvStorage` or `asyncStorage`). */
    persistKey?: string;
    /** Storage adapter for persisting conversation history across app restarts. */
    storage?: KeyValueStorage;
    /** Additional fields merged into the request JSON body (e.g. `temperature`, `max_tokens`, `tools`). */
    extraBody?: Record<string, unknown>;
    /** Custom payload transformer for proprietary backends (overrides `preset`). */
    buildBody?: (messages: AiChatMessage<TData>[], context: {
        model?: string;
        systemPrompt?: string;
        extraBody?: Record<string, unknown>;
    }) => unknown;
    /** Extra headers merged into stream requests. */
    headers?: Record<string, string>;
    /** Transport strategy (`'auto' | 'fetch' | 'xhr'`). */
    transport?: AiStreamTransport;
    /** Optional custom fetch implementation (e.g. `fetch` from `expo/fetch`). */
    fetch?: typeof fetch;
    /** Frame-batching throttle in ms. Default: `32`. */
    throttleMs?: number;
    /** Parse live partial JSON into assistant message `.data`. */
    parseJson?: boolean;
    /** Optional schema to validate structured JSON assistant responses. */
    schema?: SchemaValidator<TData>;
    /** Optional client-side tool handlers executed automatically when the model streams `toolCalls`. */
    tools?: Record<string, AiChatToolHandler>;
    /** Maximum automatic client-side tool execution rounds per `send()`. Default: `3`. */
    maxToolRounds?: number;
    onFinish?: (message: AiChatMessage<TData>, allMessages: AiChatMessage<TData>[]) => void;
    onError?: (error: ApiError) => void;
}
export interface UseAiChatReturn<TData = any> {
    messages: AiChatMessage<TData>[];
    isStreaming: boolean;
    error: ApiError | null;
    streamingText: string;
    streamingReasoning: string;
    usage: AiStreamUsage | null;
    metrics: AiStreamMetrics;
    /** Appends a user message and streams the assistant reply (plus automatic tool rounds if `tools` are configured). */
    send: (content: string, overrides?: Partial<AiStreamConfig<TData>>) => Promise<AiChatMessage<TData> | null>;
    /** Re-runs the last user turn and replaces the last assistant message. */
    regenerate: (overrides?: Partial<AiStreamConfig<TData>>) => Promise<AiChatMessage<TData> | null>;
    /** Replaces an earlier user message, trims subsequent messages, and re-streams from that point. */
    editAndResend: (messageId: string, newContent: string, overrides?: Partial<AiStreamConfig<TData>>) => Promise<AiChatMessage<TData> | null>;
    stop: () => void;
    clear: () => void;
    setMessages: (next: AiChatMessage<TData>[] | ((prev: AiChatMessage<TData>[]) => AiChatMessage<TData>[])) => void;
}
