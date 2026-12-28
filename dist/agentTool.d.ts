import { AgentToolOptions, AgentToolResult, ApiClientInstance, ApiRequestConfig } from './types';
type ToolClient = Pick<ApiClientInstance, 'post'>;
/**
 * Executes a normalized LLM function-call request, validates its arguments against
 * Standard Schema v1 / Zod / Yup / Valibot / ArkType, retries with structured
 * self-correction feedback when invalid, and optionally runs `options.onExecute(args)`.
 */
export declare function executeAgentTool<TArgs, TOutput = unknown>(options: AgentToolOptions<TArgs, TOutput>, input: unknown, config?: Partial<ApiRequestConfig>, client?: ToolClient): Promise<AgentToolResult<TArgs, TOutput>>;
export {};
