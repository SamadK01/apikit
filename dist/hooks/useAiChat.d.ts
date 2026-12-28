import { AiChatMessage, AiChatPreset, UseAiChatOptions, UseAiChatReturn } from '../types';
/**
 * Builds provider-native streaming request payloads for OpenAI Chat Completions,
 * OpenAI Responses API, Anthropic Messages, Google Gemini, and Ollama.
 */
export declare function buildChatRequestBody<TData = any>(preset: AiChatPreset, messages: AiChatMessage<TData>[], context: {
    model?: string;
    systemPrompt?: string;
    extraBody?: Record<string, unknown>;
}): Record<string, unknown>;
/**
 * Drop-in multi-turn AI chat hook for React Native & Expo.
 * Supports 60fps streaming, reasoning/thinking tokens, live partial JSON,
 * provider presets (OpenAI, Responses API, Anthropic, Gemini, Ollama),
 * optional MMKV/AsyncStorage persistence, regenerate/editAndResend, and
 * automatic multi-turn client-side tool execution loops.
 */
export declare function useAiChat<TData = any>(options: UseAiChatOptions<TData>): UseAiChatReturn<TData>;
