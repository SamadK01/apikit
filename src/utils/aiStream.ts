import { AiStreamEvent, AiStreamMode, AiStreamToolCall, AiStreamUsage } from '../types';

function numberOrUndefined(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

/**
 * Extracts normalized token usage from OpenAI, Responses API, Anthropic, Gemini, or generic payloads.
 */
export function extractStreamUsage(parsed: any): AiStreamUsage | undefined {
  if (!parsed || typeof parsed !== 'object') return undefined;

  const usage =
    parsed.usage ||
    parsed.response?.usage ||
    parsed.message?.usage ||
    parsed.usageMetadata ||
    parsed.response?.usageMetadata;

  if (!usage || typeof usage !== 'object') return undefined;

  const inputTokens =
    numberOrUndefined(usage.input_tokens) ??
    numberOrUndefined(usage.prompt_tokens) ??
    numberOrUndefined(usage.promptTokenCount) ??
    numberOrUndefined(usage.inputTokens);
  const outputTokens =
    numberOrUndefined(usage.output_tokens) ??
    numberOrUndefined(usage.completion_tokens) ??
    numberOrUndefined(usage.candidatesTokenCount) ??
    numberOrUndefined(usage.outputTokens);
  const reasoningTokens =
    numberOrUndefined(usage.output_tokens_details?.reasoning_tokens) ??
    numberOrUndefined(usage.completion_tokens_details?.reasoning_tokens) ??
    numberOrUndefined(usage.thoughtsTokenCount) ??
    numberOrUndefined(usage.reasoningTokens);
  const totalTokens =
    numberOrUndefined(usage.total_tokens) ??
    numberOrUndefined(usage.totalTokenCount) ??
    numberOrUndefined(usage.totalTokens) ??
    (inputTokens !== undefined && outputTokens !== undefined ? inputTokens + outputTokens : undefined);

  if (
    inputTokens === undefined &&
    outputTokens === undefined &&
    totalTokens === undefined &&
    reasoningTokens === undefined
  ) {
    return undefined;
  }

  return { inputTokens, outputTokens, totalTokens, reasoningTokens };
}

/**
 * Parses a JSON object emitted by any modern LLM streaming API into normalized events.
 */
export function parseAiPayloadObject(parsed: any): AiStreamEvent[] {
  if (typeof parsed === 'string') {
    return parsed ? [{ type: 'text', text: parsed, raw: parsed }] : [];
  }
  if (!parsed || typeof parsed !== 'object') return [];

  const events: AiStreamEvent[] = [];

  // 1. OpenAI Responses API events
  if (typeof parsed.type === 'string') {
    switch (parsed.type) {
      case 'response.output_text.delta':
        if (typeof parsed.delta === 'string' && parsed.delta) {
          events.push({ type: 'text', text: parsed.delta, raw: parsed });
        }
        return events;
      case 'response.reasoning_summary_text.delta':
      case 'response.reasoning_text.delta':
        if (typeof parsed.delta === 'string' && parsed.delta) {
          events.push({ type: 'reasoning', reasoning: parsed.delta, raw: parsed });
        }
        return events;
      case 'response.output_item.added':
        if (parsed.item?.type === 'function_call') {
          events.push({
            type: 'tool_call',
            toolCall: {
              index: parsed.output_index,
              id: parsed.item.call_id || parsed.item.id,
              name: parsed.item.name,
              argumentsDelta: typeof parsed.item.arguments === 'string' ? parsed.item.arguments : '',
            },
            raw: parsed,
          });
        }
        return events;
      case 'response.function_call_arguments.delta':
        if (typeof parsed.delta === 'string') {
          events.push({
            type: 'tool_call',
            toolCall: {
              index: parsed.output_index,
              id: parsed.item_id,
              argumentsDelta: parsed.delta,
            },
            raw: parsed,
          });
        }
        return events;
      case 'response.completed': {
        const usage = extractStreamUsage(parsed);
        if (usage) events.push({ type: 'usage', usage, raw: parsed });
        events.push({ type: 'done', raw: parsed });
        return events;
      }
      // Vercel AI SDK UI Message Stream (SSE JSON events)
      case 'text-delta': {
        const delta = typeof parsed.delta === 'string' ? parsed.delta : typeof parsed.textDelta === 'string' ? parsed.textDelta : '';
        if (delta) events.push({ type: 'text', text: delta, raw: parsed });
        return events;
      }
      case 'reasoning-delta':
      case 'reasoning': {
        const delta = typeof parsed.delta === 'string' ? parsed.delta : typeof parsed.textDelta === 'string' ? parsed.textDelta : typeof parsed.text === 'string' ? parsed.text : '';
        if (delta) events.push({ type: 'reasoning', reasoning: delta, raw: parsed });
        return events;
      }
      case 'tool-input-start':
        events.push({
          type: 'tool_call',
          toolCall: { id: parsed.toolCallId, name: parsed.toolName, argumentsDelta: '' },
          raw: parsed,
        });
        return events;
      case 'tool-input-delta':
        events.push({
          type: 'tool_call',
          toolCall: { id: parsed.toolCallId, argumentsDelta: parsed.inputTextDelta || parsed.delta || '' },
          raw: parsed,
        });
        return events;
      case 'finish':
      case 'finish-step': {
        const usage = extractStreamUsage(parsed);
        if (usage) events.push({ type: 'usage', usage, raw: parsed });
        return events;
      }
      // Anthropic Messages API events
      case 'content_block_start':
        if (parsed.content_block?.type === 'tool_use') {
          events.push({
            type: 'tool_call',
            toolCall: {
              index: parsed.index,
              id: parsed.content_block.id,
              name: parsed.content_block.name,
              argumentsDelta: '',
            },
            raw: parsed,
          });
        }
        return events;
      case 'content_block_delta': {
        const delta = parsed.delta;
        if (delta?.type === 'thinking_delta' && typeof delta.thinking === 'string' && delta.thinking) {
          events.push({ type: 'reasoning', reasoning: delta.thinking, raw: parsed });
        } else if (delta?.type === 'input_json_delta' && typeof delta.partial_json === 'string') {
          events.push({
            type: 'tool_call',
            toolCall: { index: parsed.index, argumentsDelta: delta.partial_json },
            raw: parsed,
          });
        } else if (typeof delta?.text === 'string' && delta.text) {
          events.push({ type: 'text', text: delta.text, raw: parsed });
        }
        return events;
      }
      case 'message_start':
      case 'message_delta': {
        const usage = extractStreamUsage(parsed);
        if (usage) events.push({ type: 'usage', usage, raw: parsed });
        return events;
      }
      case 'message_stop':
        events.push({ type: 'done', raw: parsed });
        return events;
      default:
        break;
    }
  }

  // 2. OpenAI Chat Completions / Groq / OpenRouter / DeepSeek / Together / vLLM
  const choice = parsed.choices?.[0];
  if (choice && typeof choice === 'object') {
    const delta = choice.delta || choice.message;
    if (delta && typeof delta === 'object') {
      const reasoning = delta.reasoning_content ?? delta.reasoning;
      if (typeof reasoning === 'string' && reasoning) {
        events.push({ type: 'reasoning', reasoning, raw: parsed });
      }
      if (typeof delta.content === 'string' && delta.content) {
        events.push({ type: 'text', text: delta.content, raw: parsed });
      }
      if (Array.isArray(delta.tool_calls)) {
        for (const tc of delta.tool_calls) {
          events.push({
            type: 'tool_call',
            toolCall: {
              index: tc.index,
              id: tc.id,
              name: tc.function?.name,
              argumentsDelta: typeof tc.function?.arguments === 'string' ? tc.function.arguments : '',
            },
            raw: parsed,
          });
        }
      }
    }
    const usage = extractStreamUsage(parsed);
    if (usage) events.push({ type: 'usage', usage, raw: parsed });
    return events;
  }

  // 3. Google Gemini SSE format (supports thought parts, text parts, functionCall, usageMetadata)
  const parts = parsed.candidates?.[0]?.content?.parts;
  if (Array.isArray(parts)) {
    for (const part of parts) {
      if (part?.thought === true && typeof part.text === 'string' && part.text) {
        events.push({ type: 'reasoning', reasoning: part.text, raw: parsed });
      } else if (typeof part?.text === 'string' && part.text) {
        events.push({ type: 'text', text: part.text, raw: parsed });
      } else if (part?.functionCall) {
        events.push({
          type: 'tool_call',
          toolCall: {
            name: part.functionCall.name,
            argumentsDelta: typeof part.functionCall.args === 'string'
              ? part.functionCall.args
              : JSON.stringify(part.functionCall.args ?? {}),
          },
          raw: parsed,
        });
      }
    }
    const usage = extractStreamUsage(parsed);
    if (usage) events.push({ type: 'usage', usage, raw: parsed });
    return events;
  }

  // 4. Anthropic delta shorthand without `type`
  if (parsed.delta && typeof parsed.delta === 'object') {
    if (typeof parsed.delta.thinking === 'string' && parsed.delta.thinking) {
      events.push({ type: 'reasoning', reasoning: parsed.delta.thinking, raw: parsed });
    }
    if (typeof parsed.delta.text === 'string' && parsed.delta.text) {
      events.push({ type: 'text', text: parsed.delta.text, raw: parsed });
    }
    if (events.length > 0) return events;
  }

  // 5. Ollama NDJSON (`{ message: { content, thinking } }` or `{ response }`)
  if (parsed.message && typeof parsed.message === 'object') {
    if (typeof parsed.message.thinking === 'string' && parsed.message.thinking) {
      events.push({ type: 'reasoning', reasoning: parsed.message.thinking, raw: parsed });
    }
    if (typeof parsed.message.content === 'string' && parsed.message.content) {
      events.push({ type: 'text', text: parsed.message.content, raw: parsed });
    }
    if (parsed.done === true) {
      const usage: AiStreamUsage | undefined =
        parsed.prompt_eval_count !== undefined || parsed.eval_count !== undefined
          ? {
              inputTokens: numberOrUndefined(parsed.prompt_eval_count),
              outputTokens: numberOrUndefined(parsed.eval_count),
              totalTokens:
                (numberOrUndefined(parsed.prompt_eval_count) ?? 0) +
                (numberOrUndefined(parsed.eval_count) ?? 0),
            }
          : undefined;
      if (usage) events.push({ type: 'usage', usage, raw: parsed });
      events.push({ type: 'done', raw: parsed });
    }
    if (events.length > 0) return events;
  }
  if (typeof parsed.response === 'string' && parsed.response) {
    events.push({ type: 'text', text: parsed.response, raw: parsed });
    return events;
  }

  // 6. Usage-only chunk (e.g. OpenAI `stream_options: { include_usage: true }` final chunk)
  const usage = extractStreamUsage(parsed);
  if (usage) {
    events.push({ type: 'usage', usage, raw: parsed });
  }

  // 7. Generic `{ text }` or `{ content }` or `{ reasoning }`
  if (typeof parsed.reasoning === 'string' && parsed.reasoning) {
    events.push({ type: 'reasoning', reasoning: parsed.reasoning, raw: parsed });
  }
  if (typeof parsed.text === 'string' && parsed.text) {
    events.push({ type: 'text', text: parsed.text, raw: parsed });
  } else if (typeof parsed.content === 'string' && parsed.content) {
    events.push({ type: 'text', text: parsed.content, raw: parsed });
  }

  return events;
}

/**
 * Parses a single stream line according to the configured stream mode.
 * Supports SSE (`data: ...`), OpenAI Chat/Responses, Anthropic, Gemini,
 * Vercel AI SDK Data Stream (`0:"..."`, `g:"..."`), and NDJSON.
 */
export function parseAiStreamLine(line: string, mode: AiStreamMode = 'openai'): AiStreamEvent[] {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith(':')) return [];

  // SSE event/id/retry metadata lines
  if (trimmed.startsWith('event:') || trimmed.startsWith('id:') || trimmed.startsWith('retry:')) {
    return [];
  }

  // Standard SSE `data:` line
  if (trimmed.startsWith('data:')) {
    const payload = trimmed.slice(5).trim();
    if (!payload) return [];
    if (payload === '[DONE]') return [{ type: 'done', raw: payload }];
    try {
      return parseAiPayloadObject(JSON.parse(payload));
    } catch {
      return [{ type: 'text', text: payload, raw: payload }];
    }
  }

  // Vercel AI SDK Data Stream Protocol (`0:"text"`, `g:"reasoning"`, `d:{"usage":...}`)
  if (mode === 'vercel' || mode === 'auto' || mode === 'openai' || mode === 'sse') {
    const dataPrefix = trimmed.match(/^([0-9a-z]):(.*)$/);
    if (dataPrefix) {
      const code = dataPrefix[1];
      const payload = dataPrefix[2];
      try {
        const parsed = JSON.parse(payload);
        if (code === '0' && typeof parsed === 'string') {
          return parsed ? [{ type: 'text', text: parsed, raw: parsed }] : [];
        }
        if (code === 'g' && typeof parsed === 'string') {
          return parsed ? [{ type: 'reasoning', reasoning: parsed, raw: parsed }] : [];
        }
        if ((code === 'd' || code === 'e') && parsed && typeof parsed === 'object') {
          const usage = extractStreamUsage(parsed);
          return usage ? [{ type: 'usage', usage, raw: parsed }] : [];
        }
      } catch {
        // Not valid Vercel data stream; fall through
      }
    }
  }

  // NDJSON or bare JSON object lines
  if (mode === 'ndjson' || trimmed.startsWith('{')) {
    try {
      return parseAiPayloadObject(JSON.parse(trimmed));
    } catch {
      return [];
    }
  }

  return [];
}

/**
 * Merges incoming streamed tool call deltas into an ordered array of accumulated tool calls.
 */
export function mergeToolCallDelta(
  existing: AiStreamToolCall[],
  delta: NonNullable<AiStreamEvent['toolCall']>,
): AiStreamToolCall[] {
  const next = existing.map(item => ({ ...item }));
  let targetIndex = -1;

  if (typeof delta.index === 'number') {
    targetIndex = next.findIndex(item => item.index === delta.index);
  }
  if (targetIndex === -1 && delta.id) {
    targetIndex = next.findIndex(item => item.id === delta.id);
  }

  if (targetIndex === -1) {
    const rawArguments = delta.argumentsDelta || '';
    let parsedArguments: unknown;
    try {
      if (rawArguments.trim()) parsedArguments = JSON.parse(rawArguments);
    } catch {
      parsedArguments = undefined;
    }
    next.push({
      index: delta.index ?? next.length,
      id: delta.id,
      name: delta.name || '',
      arguments: rawArguments,
      parsedArguments,
    });
    return next;
  }

  const current = next[targetIndex];
  if (delta.id && !current.id) current.id = delta.id;
  if (delta.name) current.name = current.name ? current.name : delta.name;
  if (delta.argumentsDelta) {
    current.arguments += delta.argumentsDelta;
    try {
      current.parsedArguments = JSON.parse(current.arguments);
    } catch {
      current.parsedArguments = undefined;
    }
  }
  return next;
}

/**
 * Merges usage chunks across multi-event streams (e.g. Anthropic message_start + message_delta).
 */
export function mergeStreamUsage(prev: AiStreamUsage | null, incoming: AiStreamUsage): AiStreamUsage {
  const inputTokens = incoming.inputTokens ?? prev?.inputTokens;
  const outputTokens = incoming.outputTokens ?? prev?.outputTokens;
  const reasoningTokens = incoming.reasoningTokens ?? prev?.reasoningTokens;
  const totalTokens =
    incoming.totalTokens ??
    prev?.totalTokens ??
    (inputTokens !== undefined && outputTokens !== undefined ? inputTokens + outputTokens : undefined);
  return { inputTokens, outputTokens, totalTokens, reasoningTokens };
}
