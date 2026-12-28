import { getApiKitConfig, getEngine } from './config';
import { ApiRequestConfig, ApiError, ApiResponse, ApiKitConfig, ApiEngine } from './types';
import { apiLogger } from './utils/logger';
import { parseRetryAfter, calculateBackoffWithJitter } from './utils/rateLimit';
import { uploadFile } from './utils/uploader';
import { offlineQueue } from './offline/offlineQueue';
import { validateSchema } from './utils/schema';

const tokenRefreshPromises = new WeakMap<ApiKitConfig, Promise<string | null>>();
type RequestResult<T> = { data: T | null; error: ApiError | null; status?: number; raw?: any };
type InFlight = { key: string; promise: Promise<RequestResult<any>>; controller: AbortController | null; subscribers: number; settled: boolean };
const inFlightReads = new Map<string, InFlight>();
const configIds = new WeakMap<ApiKitConfig, number>();
let nextConfigId = 1;

function configId(config: ApiKitConfig): number {
  let id = configIds.get(config);
  if (!id) { id = nextConfigId++; configIds.set(config, id); }
  return id;
}

function stableEntries(value: Record<string, any> | undefined): string {
  return Object.entries(value || {})
    .filter(([, item]) => item !== undefined && item !== null)
    .map(([key, item]) => [key.toLowerCase(), String(item)] as const)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, item]) => `${encodeURIComponent(key)}=${encodeURIComponent(item)}`)
    .join('&');
}

function resolveUrl(url: string, baseUrl?: string, params?: Record<string, any>): string {
  const fullUrl = url.startsWith('http://') || url.startsWith('https://')
    ? url
    : `${baseUrl || ''}${url}`;

  if (!params) return fullUrl;
  const queryParts: string[] = [];
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null) {
      queryParts.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
    }
  });
  if (queryParts.length === 0) return fullUrl;
  return `${fullUrl}${fullUrl.includes('?') ? '&' : '?'}${queryParts.join('&')}`;
}

function waitWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    const err: any = new Error('Request cancelled');
    err.name = 'AbortError';
    return Promise.reject(err);
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      const err: any = new Error('Request cancelled');
      err.name = 'AbortError';
      reject(err);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Coordinates a single in-flight 401 token refresh per ApiKitConfig instance.
 * Persists the returned token when `tokenStorage` is configured and invokes
 * `onTokenRefreshFailed` if refresh returns null/empty or throws.
 */
export async function refreshAuthToken(apiConfig: ApiKitConfig): Promise<string | null> {
  if (!apiConfig.refreshToken) return null;

  let refreshPromise = tokenRefreshPromises.get(apiConfig);
  if (!refreshPromise) {
    refreshPromise = (async () => {
      try {
        const newToken = await apiConfig.refreshToken!();
        if (newToken) {
          if (apiConfig.tokenStorage) {
            await apiConfig.tokenStorage.setToken(newToken);
          }
          return newToken;
        }
        apiConfig.onTokenRefreshFailed?.();
        return null;
      } catch {
        apiConfig.onTokenRefreshFailed?.();
        return null;
      } finally {
        tokenRefreshPromises.delete(apiConfig);
      }
    })();
    tokenRefreshPromises.set(apiConfig, refreshPromise);
  }

  return refreshPromise;
}

function readDedupeKey(
  methodOrConfig: ApiRequestConfig | string,
  urlOrConfig: string | any | undefined,
  config: Partial<ApiRequestConfig> | undefined,
  customConfig: ApiKitConfig | undefined,
): { key: string; signal?: AbortSignal } | null {
  const request = typeof methodOrConfig === 'string'
    ? { method: methodOrConfig, url: urlOrConfig as string, ...config }
    : methodOrConfig;
  const apiConfig = customConfig || getApiKitConfig();
  if (String(request.method || 'GET').toUpperCase() !== 'GET' || request.dedupe === false || apiConfig.dedupe === false || !request.url) return null;
  const absoluteUrl = request.url.startsWith('http://') || request.url.startsWith('https://') ? request.url : `${apiConfig.baseUrl || ''}${request.url}`;
  const namespace = apiConfig.cacheNamespace || '';
  const skipAuthFlag = request.skipToken ? '1' : '0';
  return {
    key: `${configId(apiConfig)}|${namespace}|${skipAuthFlag}|${absoluteUrl}|${stableEntries(request.params)}|${stableEntries({ ...apiConfig.headers, ...request.headers })}`,
    signal: request.signal,
  };
}

function cancelledResult(): RequestResult<any> { return { data: null, error: { message: 'Request cancelled', isNetworkError: false } }; }

function subscribeToRead<T>(entry: InFlight, signal?: AbortSignal): Promise<RequestResult<T>> {
  entry.subscribers += 1;
  return new Promise(resolve => {
    let finished = false;
    const finish = (result: RequestResult<T>) => {
      if (finished) return;
      finished = true;
      signal?.removeEventListener('abort', onAbort);
      entry.subscribers -= 1;
      if (!entry.settled && entry.subscribers === 0) {
        if (inFlightReads.get(entry.key) === entry) inFlightReads.delete(entry.key);
        entry.controller?.abort();
      }
      resolve(result);
    };
    const onAbort = () => finish(cancelledResult());
    if (signal?.aborted) return onAbort();
    signal?.addEventListener('abort', onAbort, { once: true });
    entry.promise.then(result => finish(result as RequestResult<T>), () => finish(cancelledResult()));
  });
}

function cacheKeyFor(fullUrl: string, params: Record<string, any> | undefined, namespace?: string): string {
  const query = Object.entries(params || {})
    .filter(([, value]) => value !== undefined && value !== null)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
    .join('&');
  return `${namespace || 'public'}:${fullUrl}${query ? (fullUrl.includes('?') ? '&' : '?') + query : ''}`;
}

function canRetry(method: string, config: Partial<ApiRequestConfig>): boolean {
  return method === 'GET' || method === 'PUT' || method === 'DELETE' || Boolean(config.retryUnsafe && config.idempotencyKey);
}

async function executeRequestInternal<T = any>(
  methodOrConfig: ApiRequestConfig | string,
  urlOrConfig?: string | any,
  data?: any,
  config?: Partial<ApiRequestConfig>,
  customConfig?: ApiKitConfig,
  customEngine?: ApiEngine
): Promise<RequestResult<T>> {
  let method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' = 'GET';
  let url = '';
  let finalConfig: Partial<ApiRequestConfig> = {};
  let body: any = undefined;

  if (typeof methodOrConfig === 'string') {
    method = methodOrConfig as any;
    url = urlOrConfig as string;
    body = data;
    finalConfig = config || {};
  } else {
    finalConfig = methodOrConfig as Partial<ApiRequestConfig>;
    method = (finalConfig.method || 'GET') as any;
    url = finalConfig.url || '';
    body = finalConfig.data;
  }

  if (!url) {
    return { data: null, error: { message: 'ApiKit: URL is required.' } };
  }

  const apiConfig = customConfig || getApiKitConfig();
  const engine = customEngine || getEngine();

  // Allow absolute URLs even if baseUrl is not configured
  if (!apiConfig.baseUrl && !url.startsWith('http://') && !url.startsWith('https://')) {
    return { data: null, error: { message: 'ApiKit: baseUrl not configured. Please call configureApiKit first.' } };
  }

  const maxRetries = typeof finalConfig.retry === 'number'
    ? finalConfig.retry
    : typeof apiConfig.retry === 'number' ? apiConfig.retry : 0;

  let attempt = 0;
  let lastError: ApiError | null = null;
  let hasRefreshedToken = false;
  let refreshedTokenOverride: string | null = null;

  const baseFullUrl = url.startsWith('http://') || url.startsWith('https://')
    ? url
    : `${apiConfig.baseUrl || ''}${url}`;

  // --- Caching logic (GET only) ---
  const isGet = method === 'GET';
  let cacheKey = '';
  if (isGet && apiConfig.cache && !finalConfig.skipCache) {
    cacheKey = cacheKeyFor(baseFullUrl, finalConfig.params, apiConfig.cacheNamespace);
    const cached = await apiConfig.cache.get<{ data: T; status: number; raw?: any }>(cacheKey);
    if (cached) {
      return { data: cached.data, error: null, status: cached.status, raw: cached.raw };
    }
  }

  const startTime = Date.now();

  while (attempt <= maxRetries) {
    try {
      // 1. Get token if storage is configured (or use freshly refreshed token)
      let token: string | null = refreshedTokenOverride;
      if (!token && apiConfig.tokenStorage && !finalConfig.skipToken) {
        try {
          token = await apiConfig.tokenStorage.getToken();
        } catch {
          // Ignore
        }
      }

      // 2. Prepare headers
      const headers: Record<string, string> = {
        ...apiConfig.headers,
        ...finalConfig.headers,
      };

      if (body !== undefined && typeof body !== 'string' && !(typeof FormData !== 'undefined' && body instanceof FormData) && !Object.keys(headers).some(key => key.toLowerCase() === 'content-type')) {
        headers['Content-Type'] = 'application/json';
      }

      if (token && !finalConfig.skipToken) {
        headers.Authorization = `Bearer ${token}`;
      }
      if (finalConfig.idempotencyKey && !headers['Idempotency-Key']) {
        headers['Idempotency-Key'] = finalConfig.idempotencyKey;
      }

      // 3. Build full URL
      const finalUrl = resolveUrl(url, apiConfig.baseUrl, finalConfig.params);

      // 4. Prepare request config
      const requestConfig: ApiRequestConfig = {
        url: finalUrl,
        method,
        data: method !== 'GET' ? body : undefined,
        headers,
        timeout: finalConfig.timeout ?? apiConfig.timeout,
        signal: finalConfig.signal,
      };

      // --- Interceptor: onRequest ---
      let interceptedRequestConfig = requestConfig;
      if (apiConfig.onRequest) {
        interceptedRequestConfig = await apiConfig.onRequest(requestConfig);
      }

      apiLogger.logRequest(method, interceptedRequestConfig.url, interceptedRequestConfig.headers, interceptedRequestConfig.data);

      // 5. Make request
      const response: ApiResponse<T> = await engine.request<T>(interceptedRequestConfig);

      // --- Interceptor: onResponse ---
      let interceptedResponse = response;
      if (apiConfig.onResponse) {
        interceptedResponse = await apiConfig.onResponse(response);
      }

      // 6. Handle 401 & Silent Token Refresh
      if (interceptedResponse.status === 401) {
        if (apiConfig.refreshToken && !hasRefreshedToken) {
          hasRefreshedToken = true;
          const newToken = await refreshAuthToken(apiConfig);
          if (newToken) {
            refreshedTokenOverride = newToken;
            continue;
          }
        }

        if (apiConfig.onUnauthorized) {
          apiConfig.onUnauthorized();
        }
      }

      // 7. Handle 429 Rate Limiting
      if (interceptedResponse.status === 429 && (apiConfig.retryAfter429 !== false || finalConfig.retryAfter429)) {
        const delayMs = parseRetryAfter(interceptedResponse.headers) || calculateBackoffWithJitter(attempt, 300, apiConfig.maxRetryDelay || 10000);
        if (attempt < maxRetries && canRetry(method, finalConfig)) {
          await waitWithSignal(delayMs, finalConfig.signal);
          attempt++;
          continue;
        }
      }

      // Retry transient server failures only when replaying the method is safe.
      if ((interceptedResponse.status === 408 || interceptedResponse.status === 425 || interceptedResponse.status >= 500) && attempt < maxRetries && canRetry(method, finalConfig)) {
        await waitWithSignal(calculateBackoffWithJitter(attempt, 300, apiConfig.maxRetryDelay || 10000), finalConfig.signal);
        attempt++;
        continue;
      }

      const isSuccess = interceptedResponse.status >= 200 && interceptedResponse.status < 300;
      let finalData = interceptedResponse.data;

      // 8. Runtime Schema Validation (Standard Schema v1, Zod, Yup, Valibot, ArkType) — ONLY on 2xx responses!
      if (isSuccess && finalConfig.schema) {
        const validation = await validateSchema<T>(finalConfig.schema, finalData);
        if (!validation.success) {
          let validationError: ApiError = {
            message: 'ApiKit: Response schema validation failed',
            status: interceptedResponse.status,
            details: validation.error,
          };
          if (apiConfig.onError) validationError = await apiConfig.onError(validationError);
          return {
            data: null,
            error: validationError,
            status: interceptedResponse.status,
            raw: interceptedResponse.raw,
          };
        }
        finalData = validation.data as T;
      }

      // 9. After successful GET, store in cache
      if (isGet && apiConfig.cache && finalData !== undefined && isSuccess) {
        const ttl = finalConfig.cacheTtlMs ?? 60000;
        await apiConfig.cache.set(cacheKey, { data: finalData, status: interceptedResponse.status, raw: interceptedResponse.raw }, ttl);
      }
      if (!isGet && apiConfig.cache && isSuccess) {
        await apiConfig.cache.clear?.();
      }

      const duration = Date.now() - startTime;
      apiLogger.logResponse(method, interceptedRequestConfig.url, interceptedResponse.status, duration, finalData);

      let responseError: ApiError | null = interceptedResponse.status >= 400 ? {
        message: `Request failed with status ${interceptedResponse.status}`,
        status: interceptedResponse.status,
        details: finalData,
        isUnauthorized: interceptedResponse.status === 401,
        isRateLimited: interceptedResponse.status === 429,
        retryAfterMs: interceptedResponse.status === 429 ? (parseRetryAfter(interceptedResponse.headers) ?? undefined) : undefined,
      } : null;
      if (responseError && apiConfig.onError) responseError = await apiConfig.onError(responseError);
      return {
        data: finalData,
        error: responseError,
        status: interceptedResponse.status,
        raw: interceptedResponse.raw,
      };
    } catch (error: any) {
      let apiError: ApiError;
      if (error?.name === 'AbortError' || error?.message?.includes('aborted') || error?.message === 'Request cancelled') {
        apiError = { message: 'Request cancelled', isNetworkError: false };
      } else if (error?.message?.includes('Network request failed') || error?.isNetworkError) {
        apiError = { message: 'No internet connection', isNetworkError: true };
      } else if (error?.code === 'ECONNABORTED' || error?.message?.includes('timeout') || error?.isTimeout) {
        apiError = { message: 'Request timeout', isTimeout: true };
      } else {
        apiError = {
          message: error?.message || 'An error occurred',
          status: error?.response?.status || error?.status,
          details: error?.response?.data || error?.details,
          isUnauthorized: error?.response?.status === 401 || error?.status === 401,
          isRateLimited: error?.response?.status === 429 || error?.status === 429,
          rawError: error,
        };
      }

      // --- Interceptor: onError ---
      if (apiConfig.onError) {
        apiError = await apiConfig.onError(apiError);
      }
      lastError = apiError;

      // Handle offline mutation queue
      if (apiError.isNetworkError && finalConfig.offlineQueue && method !== 'GET') {
        await offlineQueue.add({
          url,
          method,
          data: body,
          headers: finalConfig.headers,
          idempotencyKey: finalConfig.idempotencyKey,
        });
      }

      // Retry conditions (Network errors, timeouts, or 429 rate limit)
      const shouldRetry = (apiError.isNetworkError || apiError.isTimeout || apiError.isRateLimited) && attempt < maxRetries && canRetry(method, finalConfig);
      if (shouldRetry) {
        const delay = calculateBackoffWithJitter(attempt, 300, apiConfig.maxRetryDelay || 10000);
        try {
          await waitWithSignal(delay, finalConfig.signal);
        } catch {
          return { data: null, error: { message: 'Request cancelled', isNetworkError: false } };
        }
        attempt++;
        continue;
      }

      apiLogger.logError(method, url, apiError.message, apiError.details);
      return { data: null, error: apiError };
    }
  }

  return { data: null, error: lastError };
}

/**
 * Shared upload executor for both global `apiClient.upload` and `createApiClient().upload`.
 * Supports `onUploadProgress`, `onRequest`/`onResponse`/`onError` interceptors,
 * 401 silent token refresh, and response schema validation.
 */
export async function executeUpload<T = any>(
  url: string,
  formData: any,
  config?: Partial<ApiRequestConfig>,
  customConfig?: ApiKitConfig,
): Promise<RequestResult<T>> {
  const apiConfig = customConfig || getApiKitConfig();
  if (!url) {
    return { data: null, error: { message: 'ApiKit: URL is required.' } };
  }
  if (!apiConfig.baseUrl && !url.startsWith('http://') && !url.startsWith('https://')) {
    return { data: null, error: { message: 'ApiKit: baseUrl not configured. Please call configureApiKit first.' } };
  }

  let hasRefreshedToken = false;
  let refreshedTokenOverride: string | null = null;

  while (true) {
    let token: string | null = refreshedTokenOverride;
    if (!token && apiConfig.tokenStorage && !config?.skipToken) {
      try {
        token = await apiConfig.tokenStorage.getToken();
      } catch {
        // Ignore
      }
    }

    const headers: Record<string, string> = {
      ...apiConfig.headers,
      ...config?.headers,
    };
    if (token && !config?.skipToken) {
      headers.Authorization = `Bearer ${token}`;
    }
    if (config?.idempotencyKey && !headers['Idempotency-Key']) {
      headers['Idempotency-Key'] = config.idempotencyKey;
    }

    const finalUrl = resolveUrl(url, apiConfig.baseUrl, config?.params);
    let requestConfig: ApiRequestConfig = {
      url: finalUrl,
      method: config?.method || 'POST',
      data: formData,
      headers,
      timeout: config?.timeout ?? apiConfig.timeout,
      signal: config?.signal,
      onUploadProgress: config?.onUploadProgress,
    };

    if (apiConfig.onRequest) {
      requestConfig = await apiConfig.onRequest(requestConfig);
    }

    try {
      const { promise } = uploadFile<T>(requestConfig.url, requestConfig.data ?? formData, {
        ...config,
        method: requestConfig.method,
        headers: requestConfig.headers,
        timeout: requestConfig.timeout,
        signal: requestConfig.signal,
        onUploadProgress: requestConfig.onUploadProgress,
      });

      let res = await promise;
      if (apiConfig.onResponse) {
        res = await apiConfig.onResponse(res);
      }

      let finalData = res.data;
      if (config?.schema) {
        const validation = await validateSchema<T>(config.schema, finalData);
        if (!validation.success) {
          let validationError: ApiError = {
            message: 'ApiKit: Response schema validation failed',
            status: res.status,
            details: validation.error,
          };
          if (apiConfig.onError) validationError = await apiConfig.onError(validationError);
          return { data: null, error: validationError, status: res.status, raw: res.raw };
        }
        finalData = validation.data as T;
      }

      return { data: finalData, error: null, status: res.status, raw: res.raw };
    } catch (err: any) {
      if (err?.status === 401) {
        if (apiConfig.refreshToken && !hasRefreshedToken) {
          hasRefreshedToken = true;
          const newToken = await refreshAuthToken(apiConfig);
          if (newToken) {
            refreshedTokenOverride = newToken;
            continue;
          }
        }
        apiConfig.onUnauthorized?.();
      }

      let apiError: ApiError = {
        message: err?.message || 'Upload failed',
        status: err?.status,
        details: err?.details,
        isNetworkError: err?.isNetworkError,
        isTimeout: err?.isTimeout,
        isUnauthorized: err?.status === 401 || err?.isUnauthorized,
        isRateLimited: err?.status === 429 || err?.isRateLimited,
        rawError: err,
      };
      if (apiConfig.onError) {
        apiError = await apiConfig.onError(apiError);
      }
      return { data: null, error: apiError, status: err?.status, raw: err?.raw };
    }
  }
}

/**
 * Executes a request, sharing identical in-flight GETs while preserving per-caller
 * cancellation. A caller abort only detaches that caller; the transport aborts once
 * every subscriber has detached.
 */
export async function executeRequest<T = any>(
  methodOrConfig: ApiRequestConfig | string,
  urlOrConfig?: string | any,
  data?: any,
  config?: Partial<ApiRequestConfig>,
  customConfig?: ApiKitConfig,
  customEngine?: ApiEngine,
): Promise<RequestResult<T>> {
  const dedupe = readDedupeKey(methodOrConfig, urlOrConfig, config, customConfig);
  if (!dedupe) return executeRequestInternal<T>(methodOrConfig, urlOrConfig, data, config, customConfig, customEngine);

  if (dedupe.signal?.aborted) {
    return cancelledResult();
  }

  let entry = inFlightReads.get(dedupe.key);
  if (!entry) {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const sharedConfig = typeof methodOrConfig === 'string'
      ? { ...(config || {}), signal: controller?.signal }
      : { ...methodOrConfig, signal: controller?.signal };
    const sharedPromise = typeof methodOrConfig === 'string'
      ? executeRequestInternal<any>(methodOrConfig, urlOrConfig, data, sharedConfig, customConfig, customEngine)
      : executeRequestInternal<any>(sharedConfig as ApiRequestConfig, undefined, undefined, undefined, customConfig, customEngine);
    entry = { key: dedupe.key, promise: Promise.resolve(sharedPromise), controller, subscribers: 0, settled: false };
    inFlightReads.set(dedupe.key, entry);
    const cleanup = () => {
      entry!.settled = true;
      if (inFlightReads.get(dedupe.key) === entry) inFlightReads.delete(dedupe.key);
    };
    entry.promise.then(cleanup, cleanup);
  }
  return subscribeToRead<T>(entry, dedupe.signal);
}

export const apiClient = {
  async get<T = any>(url: string, config?: Partial<ApiRequestConfig>) {
    return executeRequest<T>('GET', url, undefined, config);
  },
  async post<T = any>(url: string, data?: any, config?: Partial<ApiRequestConfig>) {
    return executeRequest<T>('POST', url, data, config);
  },
  async put<T = any>(url: string, data?: any, config?: Partial<ApiRequestConfig>) {
    return executeRequest<T>('PUT', url, data, config);
  },
  async patch<T = any>(url: string, data?: any, config?: Partial<ApiRequestConfig>) {
    return executeRequest<T>('PATCH', url, data, config);
  },
  async del<T = any>(url: string, config?: Partial<ApiRequestConfig>) {
    return executeRequest<T>('DELETE', url, undefined, config);
  },
  async request<T = any>(config: ApiRequestConfig) {
    return executeRequest<T>(config);
  },
  async upload<T = any>(url: string, formData: any, config?: Partial<ApiRequestConfig>) {
    return executeUpload<T>(url, formData, config);
  },
  offlineQueue,
};
