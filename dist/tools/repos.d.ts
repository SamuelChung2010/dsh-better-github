import type { ToolDefinitionLike } from '../types.js';
import { type ToolRuntime } from './shared.js';
/**
 * `gh_account` — who is connected and what the credential can do.
 * @param runtime - plugin runtime.
 * @returns the tool definition.
 */
export declare function accountTool(runtime: ToolRuntime): ToolDefinitionLike;
/**
 * `gh_repo` — inspect, list, or search repositories.
 * @param runtime - plugin runtime.
 * @returns the tool definition.
 */
export declare function repoTool(runtime: ToolRuntime): ToolDefinitionLike;
/**
 * `gh_file` — read a file or list a directory in any repository.
 * @param runtime - plugin runtime.
 * @returns the tool definition.
 */
export declare function fileTool(runtime: ToolRuntime): ToolDefinitionLike;
/**
 * `gh_tree` — list a repository tree at a ref.
 * @param runtime - plugin runtime.
 * @returns the tool definition.
 */
export declare function treeTool(runtime: ToolRuntime): ToolDefinitionLike;
/**
 * `gh_search` — search code, issues, pull requests, commits, or repositories.
 * @param runtime - plugin runtime.
 * @returns the tool definition.
 */
export declare function searchTool(runtime: ToolRuntime): ToolDefinitionLike;
/**
 * `gh_commit` — read a commit, list history, or compare two refs.
 * @param runtime - plugin runtime.
 * @returns the tool definition.
 */
export declare function commitTool(runtime: ToolRuntime): ToolDefinitionLike;
