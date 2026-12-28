import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AiChatMessage,
  AiChatPreset,
  AiStreamConfig,
  AiStreamMetrics,
  AiStreamMode,
  AiStreamUsage,
  ApiError,
  UseAiChatOptions,
  UseAiChatReturn,
} from '../types';
import { executeAiStream } from '../utils/aiStreamRunner';

const INITIAL_METRICS: AiStreamMetrics = { ttftMs: null, durationMs: 0, tokensPerSecond: 0 };

function createMessageId(): string {
  return `msg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Builds provider-native streaming request payloads for OpenAI Chat Completions,
 * OpenAI Responses API, Anthropic Messages, Google Gemini, and Ollama.
 */
export function buildChatRequestBody<TData = any>(
  preset: AiChatPreset,
  messages: AiChatMessage<TData>[],
  context: { model?: string; systemPrompt?: string; extraBody?: Record<string, unknown> },
): Record<string, unknown> {
  const { model, systemPrompt, extraBody } = context;

  if (preset === 'responses') {
    const input = messages
      .filter(m => m.role !== 'system')
      .map(m => {
        if (m.role === 'tool') {
          return {
            type: 'function_call_output',
            call_id: m.toolCallId || m.id,
            output: m.content,
          };
        }
        return { role: m.role, content: m.content };
      });
    return {
      ...(model ? { model } : {}),
      stream: true,
      ...(systemPrompt ? { instructions: systemPrompt } : {}),
      input,
      ...extraBody,
    };
  }

  if (preset === 'anthropic') {
    const mapped = messages
      .filter(m => m.role !== 'system')
      .map(m => {
        if (m.role === 'tool') {
          return {
            role: 'user',
            content: [{ type: 'tool_result', tool_use_id: m.toolCallId || m.id, content: m.content }],
          };
        }
        return { role: m.role, content: m.content };
      });
    return {
      ...(model ? { model } : {}),
      max_tokens: 4096,
      stream: true,
      ...(systemPrompt ? { system: systemPrompt } : {}),
      messages: mapped,
      ...extraBody,
    };
  }

  if (preset === 'gemini') {
    const contents = messages
      .filter(m => m.role !== 'system')
      .map(m => {
        if (m.role === 'tool') {
          let responseObj: unknown;
          try { responseObj = JSON.parse(m.content); } catch { responseObj = { result: m.content }; }
          return {
            role: 'user',
            parts: [{ functionResponse: { name: m.toolName || 'tool', response: responseObj } }],
          };
        }
        return {
          role: m.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: m.content }],
        };
      });
    return {
      ...(systemPrompt ? { systemInstruction: { parts: [{ text: systemPrompt }] } } : {}),
      contents,
      ...extraBody,
    };
  }

  // OpenAI Chat Completions & Ollama (OpenAI-compatible message list)
  const formatted: any[] = [];
  if (systemPrompt && !messages.some(m => m.role === 'system')) {
    formatted.push({ role: 'system', content: systemPrompt });
  }
  for (const m of messages) {
    if (m.role === 'tool') {
      formatted.push({
        role: 'tool',
        tool_call_id: m.toolCallId || m.id,
        name: m.toolName,
        content: m.content,
      });
    } else if (m.role === 'assistant' && m.toolCalls && m.toolCalls.length > 0) {
      formatted.push({
        role: 'assistant',
        content: m.content || null,
        tool_calls: m.toolCalls.map((tc, idx) => ({
          id: tc.id || `call_${idx}`,
          type: 'function',
          function: { name: tc.name, arguments: tc.arguments },
        })),
      });
    } else {
      formatted.push({ role: m.role, content: m.content });
    }
  }

  return {
    ...(model ? { model } : {}),
    stream: true,
    messages: formatted,
    ...extraBody,
  };
}

function defaultModeForPreset(preset: AiChatPreset): AiStreamMode {
  if (preset === 'ollama') return 'ndjson';
  return 'openai';
}

/**
 * Drop-in multi-turn AI chat hook for React Native & Expo.
 * Supports 60fps streaming, reasoning/thinking tokens, live partial JSON,
 * provider presets (OpenAI, Responses API, Anthropic, Gemini, Ollama),
 * optional MMKV/AsyncStorage persistence, regenerate/editAndResend, and
 * automatic multi-turn client-side tool execution loops.
 */
export function useAiChat<TData = any>(options: UseAiChatOptions<TData>): UseAiChatReturn<TData> {
  const [messages, setMessagesState] = useState<AiChatMessage<TData>[]>(() => options.initialMessages || []);
  const [isStreaming, setIsStreaming] = useState<boolean>(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [streamingText, setStreamingText] = useState<string>('');
  const [streamingReasoning, setStreamingReasoning] = useState<string>('');
  const [usage, setUsage] = useState<AiStreamUsage | null>(null);
  const [metrics, setMetrics] = useState<AiStreamMetrics>(INITIAL_METRICS);

  const mountedRef = useRef(true);
  const messagesRef = useRef<AiChatMessage<TData>[]>(messages);
  messagesRef.current = messages;
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const runIdRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const activeXhrRef = useRef<XMLHttpRequest | null>(null);
  const hasMutatedRef = useRef(false);

  const persistMessages = useCallback((next: AiChatMessage<TData>[]) => {
    const { persistKey, storage } = optionsRef.current;
    if (!persistKey || !storage) return;
    try {
      void storage.setItem(persistKey, JSON.stringify(next));
    } catch {
      // Ignore persistence write errors
    }
  }, []);

  const commitMessages = useCallback((next: AiChatMessage<TData>[], shouldPersist = true) => {
    messagesRef.current = next;
    if (mountedRef.current) setMessagesState(next);
    if (shouldPersist) persistMessages(next);
  }, [persistMessages]);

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

  // Hydrate persisted conversation history on mount & clean up on unmount (Strict Mode safe)
  useEffect(() => {
    mountedRef.current = true;
    const { persistKey, storage } = optionsRef.current;
    if (persistKey && storage) {
      Promise.resolve(storage.getItem(persistKey))
        .then(raw => {
          if (!mountedRef.current || hasMutatedRef.current || !raw) return;
          try {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
              messagesRef.current = parsed;
              setMessagesState(parsed);
            }
          } catch {
            // Ignore malformed stored history
          }
        })
        .catch(() => { /* ignore */ });
    }
    return () => {
      mountedRef.current = false;
      abortActive();
    };
  }, [abortActive, options.persistKey]);

  const runTurn = useCallback(async (
    baseHistory: AiChatMessage<TData>[],
    overrides?: Partial<AiStreamConfig<TData>>,
  ): Promise<AiChatMessage<TData> | null> => {
    abortActive();
    hasMutatedRef.current = true;
    const runId = ++runIdRef.current;
    const maxRounds = Math.max(1, (optionsRef.current.maxToolRounds ?? 3) + 1);

    let history = [...baseHistory];
    let lastAssistant: AiChatMessage<TData> | null = null;

    if (mountedRef.current) {
      setIsStreaming(true);
      setError(null);
      setStreamingText('');
      setStreamingReasoning('');
    }

    for (let round = 0; round < maxRounds; round += 1) {
      const opts = optionsRef.current;
      const preset = opts.preset || 'openai';
      const body = opts.buildBody
        ? opts.buildBody(history, { model: opts.model, systemPrompt: opts.systemPrompt, extraBody: opts.extraBody })
        : buildChatRequestBody(preset, history, { model: opts.model, systemPrompt: opts.systemPrompt, extraBody: opts.extraBody });

      const assistantId = createMessageId();
      const placeholder: AiChatMessage<TData> = {
        id: assistantId,
        role: 'assistant',
        content: '',
        reasoning: '',
        data: null,
        createdAt: Date.now(),
      };

      const withPlaceholder = [...history, placeholder];
      commitMessages(withPlaceholder, false);

      const result = await executeAiStream<TData>(
        opts.endpoint,
        {
          method: 'POST',
          mode: opts.mode || defaultModeForPreset(preset),
          headers: opts.headers,
          transport: opts.transport,
          fetch: opts.fetch,
          throttleMs: opts.throttleMs ?? 32,
          parseJson: opts.parseJson,
          schema: opts.schema,
          ...overrides,
          body: overrides?.body ?? body,
        },
        {
          onAbortController: c => { abortControllerRef.current = c; },
          onXhr: x => { activeXhrRef.current = x; },
          onSnapshot: snapshot => {
            if (!mountedRef.current || runId !== runIdRef.current) return;
            setStreamingText(snapshot.text);
            setStreamingReasoning(snapshot.reasoning);
            setUsage(snapshot.usage);
            setMetrics(snapshot.metrics);
            const updated = [...history, {
              ...placeholder,
              content: snapshot.text,
              reasoning: snapshot.reasoning || undefined,
              toolCalls: snapshot.toolCalls.length > 0 ? snapshot.toolCalls : undefined,
              data: snapshot.data,
              usage: snapshot.usage,
            }];
            commitMessages(updated, false);
          },
        },
      );

      if (runId !== runIdRef.current) return null;

      if (result.error) {
        // Remove empty placeholder on error so failed turn doesn't pollute history
        commitMessages(history, true);
        if (mountedRef.current) {
          setError(result.error);
          setIsStreaming(false);
        }
        opts.onError?.(result.error);
        return null;
      }

      const finalAssistant: AiChatMessage<TData> = {
        ...placeholder,
        content: result.text,
        reasoning: result.reasoning || undefined,
        toolCalls: result.toolCalls.length > 0 ? result.toolCalls : undefined,
        data: result.data,
        usage: result.usage,
      };
      lastAssistant = finalAssistant;
      history = [...history, finalAssistant];
      commitMessages(history, true);

      if (mountedRef.current) {
        setStreamingText(result.text);
        setStreamingReasoning(result.reasoning);
        setUsage(result.usage);
        setMetrics(result.metrics);
      }

      if (result.cancelled) {
        if (mountedRef.current) setIsStreaming(false);
        return finalAssistant;
      }

      // Automatic multi-turn client-side tool execution loop
      const toolHandlers = opts.tools;
      const runnableCalls = toolHandlers && result.toolCalls.length > 0
        ? result.toolCalls.filter(call => typeof toolHandlers[call.name] === 'function')
        : [];

      if (runnableCalls.length === 0 || round + 1 >= maxRounds) {
        break;
      }

      const toolMessages: AiChatMessage<TData>[] = [];
      for (const call of runnableCalls) {
        const handler = toolHandlers![call.name];
        let parsedArgs: unknown = call.parsedArguments;
        if (parsedArgs === undefined && call.arguments) {
          try { parsedArgs = JSON.parse(call.arguments); } catch { parsedArgs = call.arguments; }
        }
        let toolOutput: string;
        try {
          const out = await handler(parsedArgs, call);
          toolOutput = typeof out === 'string' ? out : JSON.stringify(out ?? null);
        } catch (toolErr: any) {
          toolOutput = JSON.stringify({ error: toolErr?.message || 'Tool execution failed' });
        }
        toolMessages.push({
          id: createMessageId(),
          role: 'tool',
          toolCallId: call.id,
          toolName: call.name,
          content: toolOutput,
          createdAt: Date.now(),
        });
      }

      history = [...history, ...toolMessages];
      commitMessages(history, true);
    }

    if (mountedRef.current && runId === runIdRef.current) {
      setIsStreaming(false);
    }
    if (lastAssistant) {
      optionsRef.current.onFinish?.(lastAssistant, history);
    }
    return lastAssistant;
  }, [abortActive, commitMessages]);

  const send = useCallback(async (content: string, overrides?: Partial<AiStreamConfig<TData>>) => {
    const userMsg: AiChatMessage<TData> = {
      id: createMessageId(),
      role: 'user',
      content,
      createdAt: Date.now(),
    };
    const nextHistory = [...messagesRef.current, userMsg];
    commitMessages(nextHistory, true);
    return runTurn(nextHistory, overrides);
  }, [commitMessages, runTurn]);

  const regenerate = useCallback(async (overrides?: Partial<AiStreamConfig<TData>>) => {
    const current = messagesRef.current;
    let lastUserIndex = -1;
    for (let i = current.length - 1; i >= 0; i -= 1) {
      if (current[i].role === 'user') {
        lastUserIndex = i;
        break;
      }
    }
    if (lastUserIndex === -1) return null;
    const trimmed = current.slice(0, lastUserIndex + 1);
    commitMessages(trimmed, true);
    return runTurn(trimmed, overrides);
  }, [commitMessages, runTurn]);

  const editAndResend = useCallback(async (
    messageId: string,
    newContent: string,
    overrides?: Partial<AiStreamConfig<TData>>,
  ) => {
    const current = messagesRef.current;
    const idx = current.findIndex(m => m.id === messageId);
    if (idx === -1) return null;
    const edited = { ...current[idx], content: newContent };
    const trimmed = [...current.slice(0, idx), edited];
    commitMessages(trimmed, true);
    return runTurn(trimmed, overrides);
  }, [commitMessages, runTurn]);

  const stop = useCallback(() => {
    abortActive();
    if (mountedRef.current) setIsStreaming(false);
  }, [abortActive]);

  const clear = useCallback(() => {
    runIdRef.current += 1;
    hasMutatedRef.current = true;
    abortActive();
    commitMessages([], false);
    const { persistKey, storage } = optionsRef.current;
    if (persistKey && storage) {
      try { void storage.removeItem(persistKey); } catch { /* ignore */ }
    }
    if (mountedRef.current) {
      setIsStreaming(false);
      setError(null);
      setStreamingText('');
      setStreamingReasoning('');
      setUsage(null);
      setMetrics(INITIAL_METRICS);
    }
  }, [abortActive, commitMessages]);

  const setMessages = useCallback((
    next: AiChatMessage<TData>[] | ((prev: AiChatMessage<TData>[]) => AiChatMessage<TData>[]),
  ) => {
    hasMutatedRef.current = true;
    const resolved = typeof next === 'function' ? next(messagesRef.current) : next;
    commitMessages(resolved, true);
  }, [commitMessages]);

  return {
    messages,
    isStreaming,
    error,
    streamingText,
    streamingReasoning,
    usage,
    metrics,
    send,
    regenerate,
    editAndResend,
    stop,
    clear,
    setMessages,
  };
}
