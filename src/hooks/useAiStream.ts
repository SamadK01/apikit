import { useState, useCallback, useRef, useEffect } from 'react';
import {
  AiStreamConfig,
  AiStreamMetrics,
  AiStreamToolCall,
  AiStreamUsage,
  ApiError,
  UseAiStreamReturn,
} from '../types';
import { executeAiStream } from '../utils/aiStreamRunner';

const INITIAL_METRICS: AiStreamMetrics = { ttftMs: null, durationMs: 0, tokensPerSecond: 0 };

export function useAiStream<T = string>(): UseAiStreamReturn<T> {
  const [text, setText] = useState<string>('');
  const [reasoning, setReasoning] = useState<string>('');
  const [data, setData] = useState<T | null>(null);
  const [toolCalls, setToolCalls] = useState<AiStreamToolCall[]>([]);
  const [isStreaming, setIsStreaming] = useState<boolean>(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [tokensCount, setTokensCount] = useState<number>(0);
  const [usage, setUsage] = useState<AiStreamUsage | null>(null);
  const [metrics, setMetrics] = useState<AiStreamMetrics>(INITIAL_METRICS);

  const mountedRef = useRef(true);
  const streamIdRef = useRef(0);
  const stoppedManuallyRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const activeXhrRef = useRef<XMLHttpRequest | null>(null);

  const abortActive = useCallback(() => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    if (activeXhrRef.current) {
      activeXhrRef.current.abort();
      activeXhrRef.current = null;
    }
  }, []);

  const stop = useCallback(() => {
    stoppedManuallyRef.current = true;
    abortActive();
    if (mountedRef.current) {
      setIsStreaming(false);
    }
  }, [abortActive]);

  const reset = useCallback(() => {
    stop();
    if (!mountedRef.current) return;
    setText('');
    setReasoning('');
    setData(null);
    setToolCalls([]);
    setError(null);
    setTokensCount(0);
    setUsage(null);
    setMetrics(INITIAL_METRICS);
  }, [stop]);

  // Cleanup on unmount (React 18/19 Strict Mode safe)
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortActive();
    };
  }, [abortActive]);

  const stream = useCallback(async (url: string, config?: AiStreamConfig<T>): Promise<string> => {
    abortActive();
    stoppedManuallyRef.current = false;
    const currentStreamId = ++streamIdRef.current;

    if (mountedRef.current) {
      setIsStreaming(true);
      setError(null);
      setText('');
      setReasoning('');
      setData(null);
      setToolCalls([]);
      setTokensCount(0);
      setUsage(null);
      setMetrics(INITIAL_METRICS);
    }

    const result = await executeAiStream<T>(url, config, {
      onAbortController: controller => { abortControllerRef.current = controller; },
      onXhr: xhr => { activeXhrRef.current = xhr; },
      onSnapshot: snapshot => {
        if (!mountedRef.current || currentStreamId !== streamIdRef.current) return;
        setText(snapshot.text);
        setReasoning(snapshot.reasoning);
        setData(snapshot.data);
        setToolCalls(snapshot.toolCalls);
        setTokensCount(snapshot.tokenCount);
        setUsage(snapshot.usage);
        setMetrics(snapshot.metrics);
      },
    });

    if (mountedRef.current && currentStreamId === streamIdRef.current) {
      setIsStreaming(false);
      setText(result.text);
      setReasoning(result.reasoning);
      setData(result.data);
      setToolCalls(result.toolCalls);
      setTokensCount(result.tokenCount);
      setUsage(result.usage);
      setMetrics(result.metrics);
    }

    if (result.cancelled) {
      // External signal abort rejects cleanly; user-initiated `stop()` resolves with accumulated text without error banner
      if (config?.signal?.aborted && !stoppedManuallyRef.current) {
        const cancelErr: ApiError = { message: 'Streaming cancelled' };
        if (mountedRef.current && currentStreamId === streamIdRef.current) {
          setError(cancelErr);
        }
        config?.onError?.(cancelErr);
        throw cancelErr;
      }
      return result.text;
    }

    if (result.error) {
      if (mountedRef.current && currentStreamId === streamIdRef.current) {
        setError(result.error);
      }
      config?.onError?.(result.error);
      throw result.error;
    }

    config?.onComplete?.(result.text, {
      reasoning: result.reasoning,
      data: result.data,
      toolCalls: result.toolCalls,
      usage: result.usage,
      metrics: result.metrics,
    });
    return result.text;
  }, [abortActive]);

  return {
    text,
    reasoning,
    data,
    toolCalls,
    isStreaming,
    error,
    tokenCount: tokensCount,
    tokensCount,
    usage,
    metrics,
    stream,
    stop,
    reset,
  };
}
