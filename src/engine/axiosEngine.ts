import { ApiEngine, ApiRequestConfig, ApiResponse } from '../types';

function normalizeHeaders(headers: any): Record<string, string> {
  const normalized: Record<string, string> = {};
  if (!headers) return normalized;
  const source = typeof headers.toJSON === 'function' ? headers.toJSON() : headers;
  for (const [key, value] of Object.entries(source)) {
    if (value !== undefined && value !== null) {
      normalized[key.toLowerCase()] = Array.isArray(value) ? value.join(', ') : String(value);
    }
  }
  return normalized;
}

export const axiosEngine: ApiEngine = {
  async request<T = any>(config: ApiRequestConfig): Promise<ApiResponse<T>> {
    try {
      // Only import axios if this engine is used
      const axiosMod = require('axios');
      const axios = axiosMod?.default || axiosMod;

      const { url, method = 'GET', data, headers, timeout, signal } = config;
      const response = await axios({
        url,
        method,
        data,
        headers,
        timeout,
        signal,
        // Let ApiKit handle 401 refresh, 429 retry-after, and 4xx/5xx error formatting uniformly
        validateStatus: () => true,
      });
      return {
        data: response.data,
        status: response.status,
        headers: normalizeHeaders(response.headers),
        raw: response,
      };
    } catch (error: any) {
      if (error?.code === 'MODULE_NOT_FOUND') {
        throw new Error('axios not installed. Please install it: npm install axios');
      }
      throw error;
    }
  },
};
