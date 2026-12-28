# Changelog

## 3.0.0

> **100% backward compatible with v2.x APIs.** Zero runtime dependencies, dual ESM + CJS, subpath exports, and a complete React Native AI + SWR upgrade.

### Added

- **`useAiChat` (Multi-Turn AI Chat Hook):**
  - Drop-in chat state manager for React Native & Expo (`messages`, `send`, `regenerate`, `editAndResend`, `stop`, `clear`, `setMessages`, `streamingText`, `streamingReasoning`, `usage`, `metrics`).
  - Built-in request payload presets (`openai`, `responses`, `anthropic`, `gemini`, `ollama`, or custom `buildBody`).
  - Automatic chat history persistence via `persistKey` + `storage` (`mmkvStorage` / `asyncStorage`).
  - Automatic multi-turn client-side tool execution loop (`tools` map + `maxToolRounds`).
- **`useQuery` + Reactive SWR Store (`prefetchQuery`, `invalidateQueries`, `setQueryData`, `getQueryData`):**
  - Stale-While-Revalidate caching with `staleTime`, `cacheTime`, `enabled`, `keepPreviousData`, `refetchInterval`, `tags`, Standard Schema validation, and optional `subscribeFocus` / `subscribeOnline` revalidation.
- **`useMutation`:**
  - Supports both URL/method descriptors and custom async functions, `onMutate` optimistic updates with rollback context in `onError`/`onSettled`, and automatic `invalidateTags`.
- **`useOfflineQueue`:**
  - Reactive React hook backed by `offlineQueue.subscribe()` exposing `pending`, `pendingCount`, `isSyncing`, `lastResults`, `sync`, `remove`, and `clear`.
- **`useAiStream` + `executeAiStream` v3 Engine:**
  - Supports **OpenAI Chat Completions**, **OpenAI Responses API**, **Anthropic Messages (+ Extended Thinking)**, **Google Gemini SSE (+ thought parts & `usageMetadata`)**, **Vercel AI SDK UI/Data Stream**, **Ollama NDJSON**, and plain text.
  - Separated `reasoning` channel, accumulated `toolCalls`, live `metrics` (`ttftMs`, `durationMs`, `tokensPerSecond`), and exact provider `usage`.
  - **Live Partial JSON Streaming** (`parsePartialJson`) updating `data` incrementally (including markdown fences) with final schema validation.
  - Native `fetch` `ReadableStream` (`expo/fetch`, modern RN, Web, Node) with automatic `XMLHttpRequest` fallback on classic RN CLI, 60fps frame batching (`throttleMs`), `onRequest` interceptors, and silent 401 refresh.
- **`useAgentTool` + `executeAgentTool` Upgrades:**
  - Multi-provider argument extraction (OpenAI Chat & Responses API, Anthropic `tool_use`, Gemini `functionCall`), header + body token telemetry & `latencyMs`, human-readable `formatSchemaError` self-correction feedback, optional client-side `onExecute` handler (`output`), and `cancel()`.
- **Standard Schema v1 (`~standard`)** validation across REST, uploads, queries, streaming JSON, and agent tools (Zod v3/v4, Valibot, ArkType, Yup).
- **Subpath exports & Dual ESM + CJS build:**
  - `react-native-apikit`, `react-native-apikit/ai`, `react-native-apikit/storage`, `react-native-apikit/offline` with `"sideEffects": false`.
- **Bounded O(1) LRU cache** (`createMemoryCache`, upgraded `memoryCache`), MIT `LICENSE` file, and `llms-full.txt`.

### Fixed

- **Packaging (Critical RN/Expo fix):** Replaced `optionalDependencies` with `peerDependenciesMeta` (`optional: true`) so `npm install react-native-apikit` never auto-installs native modules (`react-native-mmkv`, `expo-secure-store`, `@react-native-async-storage/async-storage`, `axios`).
- **`useApi` infinite-loop fix:** Memoized `get`, `post`, `put`, `patch`, `del`, and `reset` with `useCallback`, added stale-request guarding, and fixed React 18/19 Strict Mode unmount/remount handling across all hooks.
- **`createApiClient().useApi()` fixes:** Shared the core hook implementation to fix broken `.cancel()`, missing unmount cleanup, and unstable method references.
- **Upload progress & auth fix:** Wired `onUploadProgress` properly in `uploadFile` / `apiClient.upload` / `createApiClient().upload`, plus interceptors, schema validation, and single-flight 401 refresh.
- **`react-native-mmkv` v4 (Nitro Modules) + v3 dual support:** Automatically supports both `createMMKV()`/`.remove()` (v4) and `new MMKV()`/`.delete()` (v3) with Metro-safe `try/catch` lazy loading.
- **`axiosEngine` 401/429 fix:** Enabled `validateStatus: () => true` and normalized response headers to lowercase.
- **Core hardening:** Schema validation runs only on `2xx` responses; `fetchEngine` handles empty/malformed JSON safely; retry timers cancel immediately on `AbortSignal`; 401 refresh retries even without `tokenStorage` and calls `onTokenRefreshFailed` when `null`; `usePaginatedApi` aborts on unmount/refresh/reset; `offlineQueue.sync()` retains transient `5xx`/`429`/timeout failures up to `maxRetries`.

## 2.2.0

### Added

- In-flight de-duplication for identical concurrent GET requests.
- `dedupe` request and global configuration flags; de-duplication is enabled by default.
- Regression coverage for shared successes, errors, and subscriber-aware cancellation.
- `llms.txt` with API guidance for coding agents and AI assistants.
