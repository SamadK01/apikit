import { AiStreamEvent, AiStreamMode, AiStreamToolCall, AiStreamUsage } from '../types';
/**
 * Extracts normalized token usage from OpenAI, Responses API, Anthropic, Gemini, or generic payloads.
 */
export declare function extractStreamUsage(parsed: any): AiStreamUsage | undefined;
/**
 * Parses a JSON object emitted by any modern LLM streaming API into normalized events.
 */
export declare function parseAiPayloadObject(parsed: any): AiStreamEvent[];
/**
 * Parses a single stream line according to the configured stream mode.
 * Supports SSE (`data: ...`), OpenAI Chat/Responses, Anthropic, Gemini,
 * Vercel AI SDK Data Stream (`0:"..."`, `g:"..."`), and NDJSON.
 */
export declare function parseAiStreamLine(line: string, mode?: AiStreamMode): AiStreamEvent[];
/**
 * Merges incoming streamed tool call deltas into an ordered array of accumulated tool calls.
 */
export declare function mergeToolCallDelta(existing: AiStreamToolCall[], delta: NonNullable<AiStreamEvent['toolCall']>): AiStreamToolCall[];
/**
 * Merges usage chunks across multi-event streams (e.g. Anthropic message_start + message_delta).
 */
export declare function mergeStreamUsage(prev: AiStreamUsage | null, incoming: AiStreamUsage): AiStreamUsage;
