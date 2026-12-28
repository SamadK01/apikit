import { useCallback, useEffect, useRef, useState } from 'react';
import { executeAgentTool } from '../agentTool';
import { AgentToolOptions, AgentToolResult, ApiRequestConfig, UseAgentToolReturn } from '../types';

export function useAgentTool<TArgs, TOutput = unknown>(
  options: AgentToolOptions<TArgs, TOutput>,
): UseAgentToolReturn<TArgs, TOutput> {
  const [data, setData] = useState<TArgs | null>(null);
  const [output, setOutput] = useState<TOutput | null>(null);
  const [error, setError] = useState<AgentToolResult<TArgs, TOutput>['error']>(null);
  const [isExecuting, setIsExecuting] = useState(false);
  const [telemetry, setTelemetry] = useState<UseAgentToolReturn<TArgs, TOutput>['telemetry']>(null);
  const mounted = useRef(true);
  const requestIdRef = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);
  const optionsRef = useRef(options);
  optionsRef.current = options;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      controllerRef.current?.abort();
      controllerRef.current = null;
    };
  }, []);

  const cancel = useCallback(() => {
    requestIdRef.current += 1;
    controllerRef.current?.abort();
    controllerRef.current = null;
    if (mounted.current) setIsExecuting(false);
  }, []);

  const execute = useCallback(async (input: unknown, config?: Partial<ApiRequestConfig>) => {
    controllerRef.current?.abort();
    const requestId = ++requestIdRef.current;
    const controller = !config?.signal && typeof AbortController !== 'undefined' ? new AbortController() : null;
    controllerRef.current = controller;

    if (mounted.current) {
      setIsExecuting(true);
      setError(null);
    }

    const result = await executeAgentTool<TArgs, TOutput>(optionsRef.current, input, {
      ...config,
      signal: config?.signal || controller?.signal,
    });

    if (controllerRef.current === controller) {
      controllerRef.current = null;
    }

    if (mounted.current && requestId === requestIdRef.current) {
      setData(result.data);
      setOutput(result.output ?? null);
      setError(result.error);
      setTelemetry(result.telemetry);
      setIsExecuting(false);
    }
    return result;
  }, []);

  const reset = useCallback(() => {
    cancel();
    if (mounted.current) {
      setData(null);
      setOutput(null);
      setError(null);
      setTelemetry(null);
      setIsExecuting(false);
    }
  }, [cancel]);

  return { data, output, error, isExecuting, telemetry, execute, cancel, reset };
}
