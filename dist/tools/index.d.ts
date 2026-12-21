/** The only definitions registered on ctx.tools. Keep policy and output checks here. */
import type { ToolDefinitionLike } from '../types.js';
import { type ToolRuntime } from './shared.js';
export { MIXED_TOOLS, WRITE_TOOLS } from '../approval.js';
export declare function createTools(runtime: ToolRuntime): ToolDefinitionLike[];
