import { apiClient } from './plainApiClient';
import { AgentToolOptions, AgentToolResult, AgentToolTelemetry, ApiClientInstance, ApiRequestConfig } from './types';
import { extractStreamUsage } from './utils/aiStream';
import { formatSchemaError, validateSchema } from './utils/schema';

type ToolClient = Pick<ApiClientInstance, 'post'>;

function header(raw: any, name: string): string | undefined {
  if (!raw) return undefined;
  if (typeof raw.headers?.get === 'function') return raw.headers.get(name) || undefined;
  const headers = raw.headers || {};
  return headers[name] || headers[name.toLowerCase()];
}

function telemetryFrom(raw: any, data: any, latencyMs: number): AgentToolTelemetry {
  const numberHeader = (name: string) => {
    const value = header(raw, name);
    const parsed = value === undefined ? NaN : Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  };

  const bodyUsage = extractStreamUsage(data);

  return {
    inputTokens: numberHeader('x-usage-input-tokens') ?? numberHeader('x-openai-prompt-tokens') ?? bodyUsage?.inputTokens,
    outputTokens: numberHeader('x-usage-output-tokens') ?? numberHeader('x-openai-completion-tokens') ?? bodyUsage?.outputTokens,
    totalTokens: numberHeader('x-usage-total-tokens') ?? numberHeader('x-openai-total-tokens') ?? bodyUsage?.totalTokens,
    reasoningTokens: numberHeader('x-usage-reasoning-tokens') ?? bodyUsage?.reasoningTokens,
    requestId: header(raw, 'x-request-id') || header(raw, 'request-id') || (typeof data?.id === 'string' ? data.id : undefined),
    provider: header(raw, 'x-ai-provider'),
    model: header(raw, 'x-ai-model') || (typeof data?.model === 'string' ? data.model : undefined),
    latencyMs,
  };
}

function schemaJson<T>(schema: AgentToolOptions<T>['schema']): Record<string, unknown> {
  if (typeof schema.toJSONSchema === 'function') return schema.toJSONSchema();
  return schema.jsonSchema || { type: 'object', additionalProperties: false };
}

/**
 * Extracts tool-call arguments from OpenAI Chat Completions, OpenAI Responses API,
 * Anthropic Messages (`tool_use`), Google Gemini (`functionCall`), and custom agent payloads.
 */
function extractArguments(response: any, toolName?: string): unknown {
  if (!response || typeof response !== 'object') return response;

  // 1. OpenAI Responses API (`output: [{ type: 'function_call', name, arguments }]`)
  if (Array.isArray(response.output)) {
    const calls = response.output.filter((item: any) => item?.type === 'function_call');
    const matched = (toolName && calls.find((c: any) => c?.name === toolName)) || calls[0];
    if (matched && matched.arguments !== undefined) return matched.arguments;
  }

  // 2. Anthropic Messages API (`content: [{ type: 'tool_use', name, input }]`)
  if (Array.isArray(response.content)) {
    const uses = response.content.filter((block: any) => block?.type === 'tool_use');
    const matched = (toolName && uses.find((u: any) => u?.name === toolName)) || uses[0];
    if (matched && matched.input !== undefined) return matched.input;
  }

  // 3. Google Gemini (`candidates[0].content.parts[].functionCall`)
  const parts = response.candidates?.[0]?.content?.parts;
  if (Array.isArray(parts)) {
    const calls = parts.map((p: any) => p?.functionCall).filter(Boolean);
    const matched = (toolName && calls.find((c: any) => c?.name === toolName)) || calls[0];
    if (matched && matched.args !== undefined) return matched.args;
  }

  // 4. OpenAI Chat Completions (`choices[0].message.tool_calls`) & generic `tool_calls`
  const toolCalls = response.choices?.[0]?.message?.tool_calls || response.tool_calls;
  if (Array.isArray(toolCalls) && toolCalls.length > 0) {
    const matched =
      (toolName && toolCalls.find((tc: any) => tc?.function?.name === toolName || tc?.name === toolName)) ||
      toolCalls[0];
    const args = matched?.function?.arguments ?? matched?.arguments ?? matched?.input;
    if (args !== undefined) return args;
  }

  // 5. Generic single tool_call / toolCall / arguments / data shapes
  const singleCall = response.tool_call || response.toolCall;
  if (singleCall) {
    return singleCall.function?.arguments ?? singleCall.arguments ?? singleCall.input;
  }
  return response.arguments ?? response.data?.arguments ?? response.data;
}

async function validateToolArguments<T>(
  schema: AgentToolOptions<T>['schema'],
  value: unknown,
): Promise<{ data?: T; error?: unknown }> {
  let parsed = value;
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value);
    } catch {
      return { error: 'Tool arguments are not valid JSON.' };
    }
  }
  const result = await validateSchema<T>(schema, parsed);
  return result.success ? { data: result.data } : { error: result.error };
}

/**
 * Executes a normalized LLM function-call request, validates its arguments against
 * Standard Schema v1 / Zod / Yup / Valibot / ArkType, retries with structured
 * self-correction feedback when invalid, and optionally runs `options.onExecute(args)`.
 */
export async function executeAgentTool<TArgs, TOutput = unknown>(
  options: AgentToolOptions<TArgs, TOutput>,
  input: unknown,
  config: Partial<ApiRequestConfig> = {},
  client?: ToolClient,
): Promise<AgentToolResult<TArgs, TOutput>> {
  const activeClient = client || options.client || apiClient;
  const maxAttempts = Math.max(0, options.maxCorrectionAttempts ?? 1) + 1;
  let correction: { invalidArguments: unknown; validationError: unknown } | undefined;
  let lastRaw: unknown;
  let lastTelemetry: AgentToolTelemetry = {};
  const startedAt = Date.now();

  for (let attempts = 1; attempts <= maxAttempts; attempts += 1) {
    const payload = {
      input,
      tool: {
        type: 'function',
        function: {
          name: options.name,
          description: options.description,
          parameters: schemaJson(options.schema),
          strict: true,
        },
      },
      ...(correction
        ? {
            correction: {
              tool_name: options.name,
              invalid_arguments: correction.invalidArguments,
              validation_error: formatSchemaError(correction.validationError),
              instruction: 'Return only valid JSON arguments matching the tool schema.',
            },
          }
        : {}),
    };

    const response = await activeClient.post<any>(options.endpoint, payload, {
      ...config,
      headers: { ...options.headers, ...config.headers },
    });

    lastRaw = response.raw;
    lastTelemetry = telemetryFrom(response.raw, response.data, Date.now() - startedAt);
    if (response.error) {
      return { data: null, output: null, error: response.error, telemetry: lastTelemetry, attempts, raw: response.raw };
    }

    const argumentsValue = extractArguments(response.data, options.name);
    const validation = await validateToolArguments(options.schema, argumentsValue);

    if (validation.data !== undefined) {
      if (typeof options.onExecute === 'function') {
        try {
          const output = await options.onExecute(validation.data);
          return {
            data: validation.data,
            output,
            error: null,
            telemetry: { ...lastTelemetry, latencyMs: Date.now() - startedAt },
            attempts,
            raw: response.raw,
          };
        } catch (execError: any) {
          return {
            data: validation.data,
            output: null,
            error: {
              message: execError?.message || 'Agent tool execution handler failed.',
              details: execError,
              rawError: execError,
            },
            telemetry: { ...lastTelemetry, latencyMs: Date.now() - startedAt },
            attempts,
            raw: response.raw,
          };
        }
      }

      return { data: validation.data, error: null, telemetry: lastTelemetry, attempts, raw: response.raw };
    }

    correction = { invalidArguments: argumentsValue, validationError: validation.error };
  }

  return {
    data: null,
    output: null,
    error: {
      message: 'Agent tool returned invalid arguments after correction attempts.',
      details: correction?.validationError,
    },
    telemetry: lastTelemetry,
    attempts: maxAttempts,
    raw: lastRaw,
  };
}
