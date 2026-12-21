import type { ToolDefinitionLike } from '../types.js';
import { type ToolRuntime } from './shared.js';
export declare function pushFilesTool(runtime: ToolRuntime): ToolDefinitionLike;
export declare function gitPushTool(runtime: ToolRuntime): ToolDefinitionLike;
export declare function checksTool(runtime: ToolRuntime): ToolDefinitionLike;
export declare function workflowTool(runtime: ToolRuntime): ToolDefinitionLike;
export declare function apiTool(runtime: ToolRuntime): ToolDefinitionLike;
