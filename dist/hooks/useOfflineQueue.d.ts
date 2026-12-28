import { ApiClientInstance, UseOfflineQueueReturn } from '../types';
/**
 * Reactive hook for displaying pending offline mutations and triggering manual syncs.
 */
export declare function useOfflineQueue(defaultClient?: Pick<ApiClientInstance, 'request'>): UseOfflineQueueReturn;
