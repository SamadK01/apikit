import { getApiKitConfig } from '../config';
import { refreshAuthToken } from '../plainApiClient';
import {
  AiStreamConfig,
  AiStreamEvent,
  AiStreamMetrics,
  AiStreamMode,
  AiStreamToolCall,
  AiStreamTransport,
  AiStreamUsage,
  ApiError,
  ApiKitConfig,
  ApiRequestConfig,
} from '../types';
import { estimateAiTokens } from './logger';
import { mergeStreamUsage, mergeToolCallDelta, parseAiStreamLine } from './aiStream';
import { parsePartialJson } from './partialJson';
import { validateSchema } from './schema';

export interface AiStreamSnapshot<T = any> {
  text: string;
  reasoning: string;
  data: T | null;
  toolCalls: AiStreamToolCall[];
  usage: AiStreamUsage | null;
  tokenCount: number;
  metrics: AiStreamMetrics;
}

export interface AiStreamCallbacks<T = any> {
  onSnapshot?: (snapshot: AiStreamSnapshot<T>) => void;
  onAbortController?: (controller: AbortController | null) => void;
  onXhr?: (xhr: XMLHttpRequest | null) => void;
}

export interface AiStreamRunResult<T = any> extends AiStreamSnapshot<T> {
  cancelled: boolean;
  error: ApiError | null;
}

function shouldUseFetchTransport(transport: AiStreamTransport, customFetch?: typeof fetch): boolean {
  if (transport === 'xhr') return false;
  if (transport === 'fetch') return true;
  if (customFetch) return true;

  const hasFetch = typeof globalThis.fetch === 'function';
  const hasStreamPrimitives = typeof ReadableStream !== 'undefined' && typeof TextDecoder !== 'undefined';
  if (!hasFetch || !hasStreamPrimitives) return false;

  // Classic React Native CLI `fetch` buffers responses instead of exposing `response.body`.
  // Prefer XHR on classic RN unless Expo's WinterCG fetch is active or XHR is unavailable.
  const isReactNative = typeof navigator !== 'undefined' && (navigator as any).product === 'ReactNative';
  const hasExpoFetch = Boolean((globalThis as any).expo?.FetchResponse);
  if (isReactNative && !hasExpoFetch && typeof XMLHttpRequest !== 'undefined') {
    return false;
  }
  return true;
}

function buildMetrics(startedAt: number, firstTokenAt: number | null, tokenCount: number): AiStreamMetrics {
  const durationMs = Math.max(0, Date.now() - startedAt);
  const ttftMs = firstTokenAt !== null ? Math.max(0, firstTokenAt - startedAt) : null;
  const elapsedSec = durationMs > 0 ? durationMs / 1000 : 0;
  const tokensPerSecond = elapsedSec > 0 && tokenCount > 0 ? Math.round((tokenCount / elapsedSec) * 10) / 10 : 0;
  return { ttftMs, durationMs, tokensPerSecond };
}

function parseHttpError(status: number, bodyText: string): ApiError {
  let errorMsg = `Streaming failed with status ${status}`;
  let details: any = bodyText;
  try {
    if (bodyText && bodyText.trim()) {
      details = JSON.parse(bodyText);
      if (details?.error?.message) errorMsg = details.error.message;
      else if (typeof details?.message === 'string') errorMsg = details.message;
    }
  } catch {
    details = bodyText;
  }
  return {
    message: errorMsg,
    status,
    details,
    isUnauthorized: status === 401,
    isRateLimited: status === 429,
  };
}

/**
 * Core AI streaming engine supporting native fetch ReadableStream (`expo/fetch`, modern RN, Web, Node)
 * with automatic XHR fallback, 401 silent refresh, `onRequest` interceptors, 60fps UI snapshot batching,
 * reasoning/thinking channels, live partial JSON parsing, and Standard Schema final validation.
 */
export async function executeAiStream<T = any>(
  url: string,
  config: AiStreamConfig<T> = {},
  callbacks: AiStreamCallbacks<T> = {},
  customConfig?: ApiKitConfig,
): Promise<AiStreamRunResult<T>> {
  const apiConfig = customConfig || getApiKitConfig();
  const mode: AiStreamMode = config.mode || 'openai';
  const transport: AiStreamTransport = config.transport || 'auto';
  const throttleMs = config.throttleMs ?? 32;
  const shouldParseJson = Boolean(config.parseJson || config.schema);
  const fetchImpl = config.fetch || apiConfig.streamFetch;

  let accumulated = '';
  let accumulatedReasoning = '';
  let currentData: T | null = null;
  let currentToolCalls: AiStreamToolCall[] = [];
  let currentUsage: AiStreamUsage | null = null;
  let pendingLineBuffer = '';
  const startedAt = Date.now();
  let firstTokenAt: number | null = null;

  let dirty = false;
  let flushTimer: ReturnType<typeof setTimeout> | null = null;

  const getTokenCount = () =>
    currentUsage?.outputTokens ?? estimateAiTokens(accumulated + (accumulatedReasoning ? accumulatedReasoning : ''));

  const makeSnapshot = (): AiStreamSnapshot<T> => {
    const tokenCount = getTokenCount();
    return {
      text: accumulated,
      reasoning: accumulatedReasoning,
      data: currentData,
      toolCalls: currentToolCalls,
      usage: currentUsage,
      tokenCount,
      metrics: buildMetrics(startedAt, firstTokenAt, tokenCount),
    };
  };

  const flushSnapshot = (forceJsonParse = false) => {
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    if (!dirty && !forceJsonParse) return;
    dirty = false;

    if (shouldParseJson && accumulated) {
      const partial = parsePartialJson<T>(accumulated);
      if (partial !== null) {
        currentData = partial;
        config.onPartialData?.(partial as Partial<T>);
      }
    }

    callbacks.onSnapshot?.(makeSnapshot());
  };

  const scheduleFlush = () => {
    dirty = true;
    if (throttleMs <= 0) {
      flushSnapshot();
      return;
    }
    if (!flushTimer) {
      flushTimer = setTimeout(() => {
        flushSnapshot();
      }, throttleMs);
    }
  };

  const clearFlushTimer = () => {
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
  };

  const applyEvent = (event: AiStreamEvent) => {
    config.onEvent?.(event);

    if (event.type === 'text' && event.text) {
      if (firstTokenAt === null) firstTokenAt = Date.now();
      accumulated += event.text;
      config.onToken?.(event.text, accumulated);
      scheduleFlush();
      return;
    }

    if (event.type === 'reasoning' && event.reasoning) {
      if (firstTokenAt === null) firstTokenAt = Date.now();
      accumulatedReasoning += event.reasoning;
      config.onReasoning?.(event.reasoning, accumulatedReasoning);
      scheduleFlush();
      return;
    }

    if (event.type === 'tool_call' && event.toolCall) {
      if (firstTokenAt === null) firstTokenAt = Date.now();
      currentToolCalls = mergeToolCallDelta(currentToolCalls, event.toolCall);
      config.onToolCall?.(currentToolCalls);
      scheduleFlush();
      return;
    }

    if (event.type === 'usage' && event.usage) {
      currentUsage = mergeStreamUsage(currentUsage, event.usage);
      config.onUsage?.(currentUsage);
      scheduleFlush();
    }
  };

  const handleIncomingChunk = (chunk: string) => {
    if (!chunk) return;
    if (mode === 'text') {
      applyEvent({ type: 'text', text: chunk, raw: chunk });
      return;
    }

    const lines = (pendingLineBuffer + chunk).split(/\r?\n/);
    pendingLineBuffer = lines.pop() || '';
    for (const line of lines) {
      const events = parseAiStreamLine(line, mode);
      for (const ev of events) applyEvent(ev);
    }
  };

  const flushRemainingBuffer = () => {
    if (mode === 'text' || !pendingLineBuffer) return;
    const events = parseAiStreamLine(pendingLineBuffer, mode);
    pendingLineBuffer = '';
    for (const ev of events) applyEvent(ev);
  };

  const prepareRequest = async (tokenOverride: string | null): Promise<ApiRequestConfig> => {
    const fullUrl = url.startsWith('http://') || url.startsWith('https://') ? url : `${apiConfig.baseUrl || ''}${url}`;

    let token: string | null = tokenOverride;
    if (!token && apiConfig.tokenStorage && !config.skipToken) {
      try {
        token = await apiConfig.tokenStorage.getToken();
      } catch {
        // Ignore
      }
    }

    const headers: Record<string, string> = {
      Accept: mode === 'ndjson' ? 'application/x-ndjson, application/json, text/plain' : 'text/event-stream, text/plain',
      ...(config.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...apiConfig.headers,
      ...config.headers,
    };
    if (token && !config.skipToken) {
      headers.Authorization = `Bearer ${token}`;
    }

    const reqConfig: ApiRequestConfig = {
      url: fullUrl,
      method: config.method || 'POST',
      data: config.body,
      headers,
      signal: config.signal,
    };

    return apiConfig.onRequest ? apiConfig.onRequest(reqConfig) : reqConfig;
  };

  const runFetchAttempt = async (req: ApiRequestConfig): Promise<{ status: number; errorBody?: string; aborted?: boolean }> => {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    callbacks.onAbortController?.(controller);

    const onExternalAbort = () => controller?.abort();
    if (req.signal) {
      if (req.signal.aborted) controller?.abort();
      else req.signal.addEventListener('abort', onExternalAbort, { once: true });
    }

    const activeFetch = fetchImpl || globalThis.fetch;
    const bodyData = req.data === undefined ? undefined : typeof req.data === 'string' ? req.data : JSON.stringify(req.data);

    try {
      const response = await activeFetch(req.url, {
        method: req.method || 'POST',
        headers: req.headers,
        body: req.method === 'GET' ? undefined : bodyData,
        signal: controller?.signal || req.signal,
      });

      if (response.status < 200 || response.status >= 300) {
        const errorBody = await response.text().catch(() => '');
        return { status: response.status, errorBody };
      }

      if (response.body && typeof response.body.getReader === 'function' && typeof TextDecoder !== 'undefined') {
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value) {
              const decoded = decoder.decode(value, { stream: true });
              handleIncomingChunk(decoded);
            }
          }
          const trailing = decoder.decode();
          if (trailing) handleIncomingChunk(trailing);
          flushRemainingBuffer();
        } finally {
          reader.releaseLock?.();
        }
      } else {
        const fullText = await response.text();
        handleIncomingChunk(fullText);
        flushRemainingBuffer();
      }

      return { status: response.status };
    } catch (err: any) {
      if (err?.name === 'AbortError' || controller?.signal.aborted || req.signal?.aborted) {
        return { status: 0, aborted: true };
      }
      throw err;
    } finally {
      req.signal?.removeEventListener('abort', onExternalAbort);
      callbacks.onAbortController?.(null);
    }
  };

  const runXhrAttempt = (req: ApiRequestConfig): Promise<{ status: number; errorBody?: string; aborted?: boolean }> => {
    return new Promise((resolve, reject) => {
      if (typeof XMLHttpRequest === 'undefined') {
        return reject(new Error('XMLHttpRequest is not available'));
      }

      const xhr = new XMLHttpRequest();
      callbacks.onXhr?.(xhr);
      let lastSeenLength = 0;
      let settled = false;

      const onExternalAbort = () => xhr.abort();
      const cleanup = () => {
        req.signal?.removeEventListener('abort', onExternalAbort);
        callbacks.onXhr?.(null);
      };

      const doneResolve = (val: { status: number; errorBody?: string; aborted?: boolean }) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(val);
      };

      const doneReject = (err: any) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      };

      if (req.signal) {
        if (req.signal.aborted) {
          return doneResolve({ status: 0, aborted: true });
        }
        req.signal.addEventListener('abort', onExternalAbort, { once: true });
      }

      xhr.open(req.method || 'POST', req.url, true);
      if (req.headers) {
        Object.entries(req.headers).forEach(([k, v]) => {
          if (v !== undefined) xhr.setRequestHeader(k, String(v));
        });
      }

      xhr.onprogress = () => {
        try {
          // Only parse incremental chunks for 2xx responses (status may be 0 before headers arrive on some runtimes)
          if (xhr.status >= 400) return;
          const currentText = xhr.responseText || '';
          if (currentText.length > lastSeenLength) {
            const newChunk = currentText.substring(lastSeenLength);
            lastSeenLength = currentText.length;
            handleIncomingChunk(newChunk);
          }
        } catch {
          // Ignore partial read errors on older runtimes
        }
      };

      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            const currentText = xhr.responseText || '';
            if (currentText.length > lastSeenLength) {
              handleIncomingChunk(currentText.substring(lastSeenLength));
            }
            flushRemainingBuffer();
          } catch {
            // Ignore
          }
          doneResolve({ status: xhr.status });
        } else {
          doneResolve({ status: xhr.status, errorBody: xhr.responseText || '' });
        }
      };

      xhr.onerror = () => {
        const netErr: any = new Error('Network error during streaming');
        netErr.isNetworkError = true;
        doneReject(netErr);
      };

      xhr.onabort = () => {
        doneResolve({ status: 0, aborted: true });
      };

      const bodyData = req.data === undefined || req.method === 'GET'
        ? null
        : typeof req.data === 'string'
          ? req.data
          : JSON.stringify(req.data);
      xhr.send(bodyData);
    });
  };

  let hasRefreshedToken = false;
  let tokenOverride: string | null = null;
  const useFetch = shouldUseFetchTransport(transport, fetchImpl);

  try {
    while (true) {
      const req = await prepareRequest(tokenOverride);
      const outcome = useFetch ? await runFetchAttempt(req) : await runXhrAttempt(req);

      if (outcome.aborted) {
        clearFlushTimer();
        flushSnapshot(true);
        return { ...makeSnapshot(), cancelled: true, error: null };
      }

      if (outcome.status === 401) {
        if (apiConfig.refreshToken && !hasRefreshedToken) {
          hasRefreshedToken = true;
          const newToken = await refreshAuthToken(apiConfig);
          if (newToken) {
            tokenOverride = newToken;
            continue;
          }
        }
        apiConfig.onUnauthorized?.();
      }

      if (outcome.status < 200 || outcome.status >= 300) {
        clearFlushTimer();
        let apiError = parseHttpError(outcome.status, outcome.errorBody || '');
        if (apiConfig.onError) apiError = await apiConfig.onError(apiError);
        return { ...makeSnapshot(), cancelled: false, error: apiError };
      }

      // Finalize structured JSON parsing & optional schema validation
      clearFlushTimer();
      if (shouldParseJson) {
        const parsed = parsePartialJson<T>(accumulated);
        if (config.schema) {
          if (parsed === null) {
            let schemaErr: ApiError = {
              message: 'ApiKit: Streamed response did not contain valid JSON',
              status: outcome.status,
              details: accumulated,
            };
            if (apiConfig.onError) schemaErr = await apiConfig.onError(schemaErr);
            return { ...makeSnapshot(), cancelled: false, error: schemaErr };
          }
          const validation = await validateSchema<T>(config.schema, parsed);
          if (!validation.success) {
            let schemaErr: ApiError = {
              message: 'ApiKit: Streamed response schema validation failed',
              status: outcome.status,
              details: validation.error,
            };
            if (apiConfig.onError) schemaErr = await apiConfig.onError(schemaErr);
            return { ...makeSnapshot(), cancelled: false, error: schemaErr };
          }
          currentData = validation.data as T;
        } else if (parsed !== null) {
          currentData = parsed;
        }
      }

      const finalSnapshot = makeSnapshot();
      callbacks.onSnapshot?.(finalSnapshot);
      return { ...finalSnapshot, cancelled: false, error: null };
    }
  } catch (err: any) {
    clearFlushTimer();
    let apiError: ApiError = {
      message: err?.message || 'Network error during streaming',
      isNetworkError: Boolean(err?.isNetworkError || err?.message?.includes('Network') || err?.name === 'TypeError'),
      rawError: err,
    };
    if (apiConfig.onError) apiError = await apiConfig.onError(apiError);
    return { ...makeSnapshot(), cancelled: false, error: apiError };
  }
}
