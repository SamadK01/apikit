import { ApiKitConfig, ApiEngine } from './types';
import { fetchEngine } from './engine/fetchEngine';
import { axiosEngine } from './engine/axiosEngine';
import { setDebugMode } from './utils/logger';
import { offlineQueue } from './offline/offlineQueue';

const apiKitConfig: ApiKitConfig = {
  baseUrl: '',
  engine: 'fetch',
  retry: 0,
  retryAfter429: true,
  timeout: 10000,
  headers: {},
  debug: false,
};

let currentEngine: ApiEngine = fetchEngine;

export function configureApiKit(config: ApiKitConfig): void {
  // Mutate in place to keep singleton WeakMap identity stable for dedupe & single-flight token refresh
  Object.assign(apiKitConfig, config);

  if (config.debug !== undefined) {
    setDebugMode(config.debug);
  }

  if (config.offlineStorage !== undefined) {
    offlineQueue.setStorage(config.offlineStorage || null);
  }
  if (config.offlineMaxRetries !== undefined) {
    offlineQueue.setMaxRetries(config.offlineMaxRetries);
  }

  // Set the engine based on config
  if (config.engine === 'axios') {
    currentEngine = axiosEngine;
  } else if (config.engine === 'fetch') {
    currentEngine = fetchEngine;
  } else if (config.engine) {
    currentEngine = config.engine;
  }
}

export function getApiKitConfig(): ApiKitConfig {
  return apiKitConfig;
}

export function getEngine(): ApiEngine {
  return currentEngine;
}
