import { AgentToolOptions, UseAgentToolReturn } from '../types';
export declare function useAgentTool<TArgs, TOutput = unknown>(options: AgentToolOptions<TArgs, TOutput>): UseAgentToolReturn<TArgs, TOutput>;
