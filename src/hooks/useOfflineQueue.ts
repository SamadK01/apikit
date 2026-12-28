import { useCallback, useEffect, useRef, useState } from 'react';
import { apiClient } from '../plainApiClient';
import { offlineQueue } from '../offline/offlineQueue';
import { ApiClientInstance, OfflineMutation, OfflineSyncResult, UseOfflineQueueReturn } from '../types';

/**
 * Reactive hook for displaying pending offline mutations and triggering manual syncs.
 */
export function useOfflineQueue(defaultClient?: Pick<ApiClientInstance, 'request'>): UseOfflineQueueReturn {
  const [pending, setPending] = useState<OfflineMutation[]>([]);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [lastResults, setLastResults] = useState<OfflineSyncResult[]>([]);
  const mountedRef = useRef(true);
  const clientRef = useRef(defaultClient);
  clientRef.current = defaultClient;

  useEffect(() => {
    mountedRef.current = true;
    void offlineQueue.getPending().then(items => {
      if (mountedRef.current) setPending(items);
    });
    const unsub = offlineQueue.subscribe(items => {
      if (mountedRef.current) setPending(items);
    });
    return () => {
      mountedRef.current = false;
      unsub();
    };
  }, []);

  const sync = useCallback(async (client?: Pick<ApiClientInstance, 'request'>) => {
    if (mountedRef.current) setIsSyncing(true);
    try {
      const results = await offlineQueue.sync(client || clientRef.current || apiClient);
      if (mountedRef.current) setLastResults(results);
      return results;
    } finally {
      if (mountedRef.current) setIsSyncing(false);
    }
  }, []);

  const remove = useCallback(async (id: string) => {
    await offlineQueue.remove(id);
  }, []);

  const clear = useCallback(async () => {
    await offlineQueue.clear();
  }, []);

  return {
    pending,
    pendingCount: pending.length,
    isSyncing,
    lastResults,
    sync,
    remove,
    clear,
  };
}
