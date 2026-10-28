/**
 * The tool surface assembled for one plugin instance.
 * @module dsh-gh/tools
 */
import type { ToolDefinitionLike } from '../types.js';
import { type ToolRuntime } from './shared.js';
/** Tools that mutate GitHub state and therefore pass through the approval gate. */
export declare const WRITE_TOOLS: Set<string>;
/**
 * Tools that mix reads and writes.
 *
 * They stay registered in a read-only deployment because their read actions
 * are useful (`gh_workflow` `logs`, GET `gh_api`), and each tool refuses its
 * own mutating actions when `readOnly` is set.
 */
export declare const MIXED_TOOLS: Set<string>;
/**
 * Build every tool definition for one plugin instance.
 * @param runtime - the plugin runtime.
 * @returns the tool definitions in registration order.
 */
export declare function createTools(runtime: ToolRuntime): ToolDefinitionLike[];
