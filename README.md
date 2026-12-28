# ApiKit

> **Zero-dependency, AI-native API, SWR & LLM streaming toolkit for React Native and Expo.**

[![npm](https://img.shields.io/npm/v/react-native-apikit.svg?style=flat-square)](https://www.npmjs.com/package/react-native-apikit)
[![license](https://img.shields.io/badge/license-MIT-0ea5e9.svg?style=flat-square)](LICENSE)
![New Architecture](https://img.shields.io/badge/RN%20New%20Architecture-ready-111827.svg?style=flat-square)
![Expo](https://img.shields.io/badge/Expo-Go%20%26%20Dev%20Builds-4630EB.svg?style=flat-square)
![TypeScript](https://img.shields.io/badge/TypeScript-first-3178C6.svg?style=flat-square)
![dependencies](https://img.shields.io/badge/runtime%20dependencies-0-10b981.svg?style=flat-square)

**ApiKit v3** gives React Native & Expo apps one lightweight, tree-shakable toolkit for **AI chat & 60fps LLM streaming**, **live partial JSON (Generative UI)**, **declarative SWR queries (`useQuery`)**, **optimistic mutations (`useMutation`)**, **silent 401 token refresh**, **upload progress**, and **offline-first sync** — with **zero runtime dependencies**, **zero Node polyfills**, and **dual ESM + CJS subpath exports**.

## Why ApiKit in the AI Era?

Building a modern React Native app usually forces you to glue together 4–5 packages (`axios`, `tanstack-query`, `ai` + ReadableStream polyfills, custom SSE parsers, custom 401 refresh queues, custom offline sync). ApiKit ships all of them cleanly in one pure-JS, Hermes-friendly, New-Architecture-ready package:

| Capability | ApiKit v3 | Raw `fetch` / Axios | TanStack Query + Vercel AI SDK on RN |
| --- | --- | --- | --- |
| Required runtime dependencies | **0** (optional `peerDependenciesMeta`) | 0–1 | Many + polyfills often needed |
| Dual ESM + CJS + Subpath tree-shaking | **Yes** (`/ai`, `/storage`, `/offline`) | Varies | Varies |
| Multi-turn AI Chat (`useAiChat`) + MMKV persistence | **Built-in** | Custom | Custom persistence + RN setup |
| OpenAI Chat & Responses API, Anthropic Thinking, Gemini, Vercel, Ollama | **Built-in (`useAiStream`)** | Custom | Provider adapters |
| 60fps Frame-Batched Streaming + Live Partial JSON (`data`) | **Built-in** | Custom | Separate parser |
| Declarative SWR (`useQuery`) + Optimistic `useMutation` | **Built-in** | Custom | Built-in (heavy) |
| Silent single-flight 401 refresh (REST + Uploads + Streams) | **Built-in** | Custom interceptors | Custom |
| Offline mutation queue + `useOfflineQueue` badge hook | **Built-in** | Custom | Custom |
| Validation | **Standard Schema v1** (Zod, Valibot, ArkType, Yup) | Manual | Manual |
| Storage adapters | **MMKV v4 (Nitro) & v3**, AsyncStorage, Expo SecureStore | Manual | Manual |

> **AI Coding Agents (Cursor, Claude Code, Antigravity, Copilot):** ApiKit ships [`llms.txt`](llms.txt) and [`llms-full.txt`](llms-full.txt) right inside the repo and npm package for accurate, zero-hallucination code generation.

## Install

```sh
npm install react-native-apikit
# or: yarn add react-native-apikit
# or: pnpm add react-native-apikit
```

Optional platform adapters are declared under `peerDependenciesMeta` (`optional: true`), so they are **never** auto-installed. Install only what your app uses:

```sh
npm install react-native-mmkv                    # v4 (Nitro) or v3 ultra-fast storage
npm install @react-native-async-storage/async-storage
npx expo install expo-secure-store                # Expo encrypted token storage
npm install axios                                 # optional Axios engine
```

### Tree-shakable subpath imports

```ts
import { useAiChat, useAiStream, useAgentTool } from 'react-native-apikit/ai';
import { mmkvToken, mmkvStorage, createMemoryCache } from 'react-native-apikit/storage';
import { offlineQueue, useOfflineQueue } from 'react-native-apikit/offline';
```

## Quick start

Configure once at app startup (e.g. `App.tsx` or `_layout.tsx`):

```ts
import { AppState } from 'react-native';
import { configureApiKit, mmkvToken, mmkvStorage } from 'react-native-apikit';

configureApiKit({
  baseUrl: 'https://api.example.com',
  tokenStorage: mmkvToken,
  offlineStorage: mmkvStorage,
  retry: 2,
  refreshToken: async () => {
    const res = await fetch('https://api.example.com/auth/refresh', { method: 'POST' });
    return (await res.json()).accessToken;
  },
  // Optional: enable SWR revalidation when the app returns to the foreground
  subscribeFocus: onFocus => {
    const sub = AppState.addEventListener('change', s => { if (s === 'active') onFocus(); });
    return () => sub.remove();
  },
});
```

---

## 1. Multi-Turn AI Chat (`useAiChat`)

Build a full ChatGPT / Claude / Gemini chat screen in React Native in ~20 lines — with 60fps streaming, separated thinking/reasoning tokens, automatic **MMKV persistence**, `regenerate`, `editAndResend`, and **automatic client-side tool-calling loops**:

```tsx
import { useAiChat, mmkvStorage } from 'react-native-apikit';

function ChatScreen() {
  const { messages, isStreaming, send, regenerate, stop, clear, metrics } = useAiChat({
    endpoint: '/v1/responses',        // or '/v1/chat/completions', Anthropic, Gemini, Ollama
    preset: 'responses',              // 'openai' | 'responses' | 'anthropic' | 'gemini' | 'ollama'
    model: 'gpt-5',
    systemPrompt: 'You are a concise mobile assistant.',
    persistKey: 'chat:assistant',     // auto-saves & hydrates across app restarts!
    storage: mmkvStorage,
    tools: {
      // Automatically executed when the model streams a tool call, then feeds result back to LLM
      get_weather: async ({ city }) => fetchWeather(city),
    },
  });

  return (
    <>
      {messages.map(m => (
        <View key={m.id}>
          {m.reasoning ? <Text style={{ opacity: 0.6 }}>Thinking: {m.reasoning}</Text> : null}
          <Text>{m.content}</Text>
        </View>
      ))}
      <Button title={isStreaming ? 'Stop' : 'Ask'} onPress={() => isStreaming ? stop() : send('Plan a 3-day trip to Skardu')} />
    </>
  );
}
```

## 2. 60fps AI Streaming & Live Partial JSON (`useAiStream`)

`useAiStream` batches UI state updates at smooth 60fps (`throttleMs: 32`), auto-selects native `fetch` `ReadableStream` (`expo/fetch`, modern RN, Web) with automatic `XMLHttpRequest` fallback on classic RN CLI, runs `onRequest` interceptors & single-flight `401` refresh, and tracks live **TTFT**, **tokens/sec**, and provider **usage**.

### Streaming structured JSON (Generative UI cards)

Pass `parseJson: true` or any **Standard Schema v1** / Zod / Valibot / ArkType `schema`. ApiKit incrementally repairs partial JSON (including markdown code fences) into `data` as tokens stream in, and validates the final object on completion:

```tsx
import { useAiStream } from 'react-native-apikit';

function RecipeGenerator() {
  const { data, reasoning, isStreaming, metrics, stream, stop } = useAiStream<RecipeCard>();

  const generate = () =>
    stream('/v1/chat/completions', {
      body: { model: 'gpt-4o-mini', stream: true, messages: [{ role: 'user', content: 'Return JSON recipe for Biryani' }] },
      schema: RecipeCardSchema, // Standard Schema v1 (Zod, Valibot, ArkType)
    });

  return (
    <>
      {data?.title && <Text>{data.title}</Text>}
      {data?.steps?.map((step, i) => <Text key={i}>{step}</Text>)}
      {metrics.ttftMs !== null && <Text>{metrics.ttftMs}ms TTFT · {metrics.tokensPerSecond} tok/s</Text>}
    </>
  );
}
```

**Wire protocols parsed automatically:** OpenAI Chat Completions, OpenAI Responses API, Anthropic Messages (+ Extended Thinking), Google Gemini SSE (+ `thought` parts & `usageMetadata`), Vercel AI SDK UI & Data Stream (`0:"..."`, `g:"..."`), Ollama NDJSON (`mode: 'ndjson'`), and plain text (`mode: 'text'`). For service-layer streaming outside React, use `executeAiStream(url, config)`.

## 3. Declarative SWR Queries (`useQuery`) & Optimistic Mutations (`useMutation`)

Instant cached renders, background revalidation, tag-based invalidation, `prefetchQuery`, `keepPreviousData`, and zero-boilerplate optimistic rollback:

```tsx
import { useQuery, useMutation, setQueryData, prefetchQuery } from 'react-native-apikit';

function PostsScreen() {
  const { data, isLoading, isValidating, refetch } = useQuery<Post[]>('/posts', {
    tags: ['posts'],
    staleTime: 30_000,
    schema: PostListSchema, // validated on 2xx only
  });

  const createPost = useMutation<Post, { title: string }>(
    { url: '/posts', method: 'POST', config: { offlineQueue: true } },
    {
      invalidateTags: ['posts'],
      onMutate: vars =>
        setQueryData<Post[]>('/posts', prev => [{ id: 'temp', title: vars.title }, ...(prev || [])]),
      onError: (_err, _vars, previous) => {
        if (previous) setQueryData('/posts', previous); // automatic rollback
      },
    },
  );

  // Warm cache on press-in before navigating to detail screen
  const onPressIn = (id: string) => void prefetchQuery(`/posts/${id}`, { staleTime: 60_000 });
}
```

## 4. Imperative REST (`useApi`, `apiClient`, `createApiClient`) & Infinite Lists (`usePaginatedApi`)

`useApi<T>()` exposes referentially stable `get`, `post`, `put`, `patch`, `del`, `reset` methods (safe in `useEffect` deps & React 18/19 Strict Mode) with automatic unmount cancellation:

```tsx
const { get, data, loading, error } = useApi<User>();
useEffect(() => { get('/me'); }, [get]);
```

Outside React, use `apiClient` or isolated `createApiClient({ baseUrl, timeout, ... })` (which also exposes a scoped `client.useApi()`). Identical concurrent GET requests are automatically deduplicated.

For infinite FlatLists (offset or cursor):

```tsx
const feed = usePaginatedApi<Post>('/feed', {
  mode: 'cursor',
  pageSize: 25,
  cursorParamName: 'after',
  getPage: res => ({ items: res.data, nextCursor: res.pageInfo.endCursor, hasMore: res.pageInfo.hasNextPage }),
});
```

## 5. Agent Tools (`useAgentTool` & `executeAgentTool`)

Strict function-tool formatting, multi-provider extraction (OpenAI Chat & Responses API, Anthropic `tool_use`, Gemini `functionCall`), Standard Schema validation, structured self-correction retries, header + body token telemetry, optional `onExecute` handler, and `cancel()`:

```tsx
const weather = useAgentTool({
  endpoint: '/agent/tools',
  name: 'get_weather',
  description: 'Returns the current weather for a city.',
  schema: WeatherArgsSchema,
  maxCorrectionAttempts: 1,
  onExecute: async args => fetchWeather(args.city, args.units),
});

const result = await weather.execute({ message: 'Weather in Karachi?' });
// result.data (validated args), result.output (onExecute return), result.telemetry (tokens + latencyMs)
```

## 6. Offline Mutations & Reactive Queue Hook (`useOfflineQueue`)

Queued non-GET mutations persist via `offlineStorage` (MMKV/AsyncStorage), deduplicate by `idempotencyKey`, preserve transient `5xx`/`429`/timeout errors during sync up to `offlineMaxRetries`, and drive reactive UI indicators:

```tsx
import { useOfflineQueue, offlineQueue, apiClient } from 'react-native-apikit';

function OfflineBanner() {
  const { pendingCount, isSyncing, sync } = useOfflineQueue();
  if (pendingCount === 0) return null;
  return <Button title={`Sync ${pendingCount} offline changes`} disabled={isSyncing} onPress={() => sync()} />;
}

// Auto-sync when connectivity returns (NetInfo remains optional)
offlineQueue.startAutoSync(apiClient, onOnline => NetInfo.addEventListener(s => s.isConnected && onOnline()));
```

## 7. File Uploads with Progress & 401 Refresh

```ts
const form = new FormData();
form.append('avatar', { uri, name: 'avatar.jpg', type: 'image/jpeg' } as any);

const { data, error } = await apiClient.upload('/me/avatar', form, {
  onUploadProgress: ({ percent }) => setProgress(percent),
});
```

## API Reference Summary

| Export | Subpath | Purpose |
| --- | --- | --- |
| `configureApiKit`, `apiClient`, `createApiClient` | `.` | Global & isolated HTTP clients with 401 refresh, dedupe, retries, interceptors |
| `useQuery`, `prefetchQuery`, `invalidateQueries`, `setQueryData`, `getQueryData` | `.` | Declarative SWR caching, focus/reconnect revalidation, optimistic updates |
| `useMutation` | `.` | Optimistic mutations with rollback & automatic tag invalidation |
| `useApi`, `usePaginatedApi` | `.` | Imperative component REST state & cursor/offset infinite pagination |
| `useAiChat`, `buildChatRequestBody` | `.` & `./ai` | Multi-turn AI chat with presets, persistence, regenerate, edit, and tool loops |
| `useAiStream`, `executeAiStream`, `parsePartialJson`, `parseAiStreamLine` | `.` & `./ai` | 60fps LLM/reasoning streaming, live partial JSON, TTFT/tok-per-sec telemetry |
| `useAgentTool`, `executeAgentTool` | `.` & `./ai` | Multi-provider tool calling, Standard Schema validation, self-correction, `onExecute` |
| `offlineQueue`, `useOfflineQueue` | `.` & `./offline` | Persistent FIFO offline mutation queue & reactive status hook |
| `mmkvToken`, `mmkvStorage`, `asyncStorage*`, `secureStore*`, `createMemoryCache` | `.` & `./storage` | MMKV v4/v3, AsyncStorage, SecureStore, and bounded O(1) LRU cache |
| `uploadFile`, `fetchEngine`, `axiosEngine`, `validateSchema` | `.` | Uploads, transports, and Standard Schema v1 validation |

## Compatibility

- React `>=17` (React 18 & 19 Strict Mode verified)
- React Native `>=0.64` (New Architecture / Fabric / TurboModules / Hermes ready — pure JS/TS)
- Expo (`expo/fetch` & Expo Go compatible) and React Native CLI
- Android, iOS, Web, and Node (dual ESM + CJS)

## License

MIT © [SamadK01](https://github.com/SamadK01) — see [LICENSE](LICENSE).
