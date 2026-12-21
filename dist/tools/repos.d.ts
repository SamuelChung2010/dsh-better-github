import type { ToolDefinitionLike } from '../types.js';
import { type ToolRuntime } from './shared.js';
export declare function accountTool(runtime: ToolRuntime): ToolDefinitionLike;
export declare function repoTool(runtime: ToolRuntime): ToolDefinitionLike;
export declare function fileTool(runtime: ToolRuntime): ToolDefinitionLike;
export declare function treeTool(runtime: ToolRuntime): ToolDefinitionLike;
export declare function searchTool(runtime: ToolRuntime): ToolDefinitionLike;
export declare function commitTool(runtime: ToolRuntime): ToolDefinitionLike;
