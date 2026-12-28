import { ApiKitConfig, ApiRequestConfig, ApiEngine, UseApiReturn } from './types';
import { fetchEngine } from './engine/fetchEngine';
import { axiosEngine } from './engine/axiosEngine';
import { executeRequest, executeUpload } from './plainApiClient';
import { useApiWithClient } from './hooks/useApi';

export function createApiClient(customConfig: ApiKitConfig) {
  const config: ApiKitConfig = {
    baseUrl: '',
    engine: 'fetch',
    retry: 0,
    retryAfter429: true,
    timeout: 10000,
    headers: {},
    ...customConfig,
  };

  let engine: ApiEngine = fetchEngine;
  if (config.engine === 'axios') {
    engine = axiosEngine;
  } else if (config.engine === 'fetch') {
    engine = fetchEngine;
  } else if (config.engine) {
    engine = config.engine;
  }

  const client = {
    config,
    async get<T = any>(url: string, reqConfig?: Partial<ApiRequestConfig>) {
      return executeRequest<T>('GET', url, undefined, reqConfig, config, engine);
    },
    async post<T = any>(url: string, data?: any, reqConfig?: Partial<ApiRequestConfig>) {
      return executeRequest<T>('POST', url, data, reqConfig, config, engine);
    },
    async put<T = any>(url: string, data?: any, reqConfig?: Partial<ApiRequestConfig>) {
      return executeRequest<T>('PUT', url, data, reqConfig, config, engine);
    },
    async patch<T = any>(url: string, data?: any, reqConfig?: Partial<ApiRequestConfig>) {
      return executeRequest<T>('PATCH', url, data, reqConfig, config, engine);
    },
    async del<T = any>(url: string, reqConfig?: Partial<ApiRequestConfig>) {
      return executeRequest<T>('DELETE', url, undefined, reqConfig, config, engine);
    },
    async request<T = any>(reqConfig: ApiRequestConfig) {
      return executeRequest<T>(reqConfig, undefined, undefined, undefined, config, engine);
    },
    async upload<T = any>(url: string, formData: any, reqConfig?: Partial<ApiRequestConfig>) {
      return executeUpload<T>(url, formData, reqConfig, config);
    },
    useApi<T = any>(): UseApiReturn<T> {
      return useApiWithClient<T>(config, engine);
    },
  };

  return client;
}
