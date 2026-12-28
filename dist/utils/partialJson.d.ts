/**
 * Zero-dependency incremental JSON repair & parser for streaming LLM structured outputs.
 * Safely parses incomplete JSON objects/arrays as tokens arrive, including markdown code fences.
 */
/**
 * Attempts to parse complete or partial JSON emitted by a streaming LLM.
 * Returns `null` when the text does not yet contain a parseable JSON value.
 */
export declare function parsePartialJson<T = unknown>(input: string): T | null;
