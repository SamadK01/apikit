import { AiStreamConfig, AiStreamMetrics, AiStreamToolCall, AiStreamUsage, ApiError, ApiKitConfig } from '../types';
export interface AiStreamSnapshot<T = any> {
    text: string;
    reasoning: string;
    data: T | null;
    toolCalls: AiStreamToolCall[];
    usage: AiStreamUsage | null;
    tokenCount: number;
    metrics: AiStreamMetrics;
}
export interface AiStreamCallbacks<T = any> {
    onSnapshot?: (snapshot: AiStreamSnapshot<T>) => void;
    onAbortController?: (controller: AbortController | null) => void;
    onXhr?: (xhr: XMLHttpRequest | null) => void;
}
export interface AiStreamRunResult<T = any> extends AiStreamSnapshot<T> {
    cancelled: boolean;
    error: ApiError | null;
}
/**
 * Core AI streaming engine supporting native fetch ReadableStream (`expo/fetch`, modern RN, Web, Node)
 * with automatic XHR fallback, 401 silent refresh, `onRequest` interceptors, 60fps UI snapshot batching,
 * reasoning/thinking channels, live partial JSON parsing, and Standard Schema final validation.
 */
export declare function executeAiStream<T = any>(url: string, config?: AiStreamConfig<T>, callbacks?: AiStreamCallbacks<T>, customConfig?: ApiKitConfig): Promise<AiStreamRunResult<T>>;
