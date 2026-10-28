import type { ToolDefinitionLike } from '../types.js';
import { type ToolRuntime } from './shared.js';
/**
 * `gh_push_files` — commit one or more file changes to a branch without a local clone.
 *
 * This is the Git Data API path Codex uses for "push changes": blobs → tree →
 * commit → ref. It works on any repository the account can write to.
 * @param runtime - plugin runtime.
 * @returns the tool definition.
 */
export declare function pushFilesTool(runtime: ToolRuntime): ToolDefinitionLike;
/**
 * `gh_git_push` — push the workspace branch with the connected credential.
 * @param runtime - plugin runtime.
 * @returns the tool definition.
 */
export declare function gitPushTool(runtime: ToolRuntime): ToolDefinitionLike;
/**
 * `gh_checks` — read CI status for a pull request or a ref.
 * @param runtime - plugin runtime.
 * @returns the tool definition.
 */
export declare function checksTool(runtime: ToolRuntime): ToolDefinitionLike;
/**
 * `gh_workflow` — inspect or trigger GitHub Actions.
 * @param runtime - plugin runtime.
 * @returns the tool definition.
 */
export declare function workflowTool(runtime: ToolRuntime): ToolDefinitionLike;
/**
 * `gh_api` — call any GitHub REST endpoint through `gh`.
 * @param runtime - plugin runtime.
 * @returns the tool definition.
 */
export declare function apiTool(runtime: ToolRuntime): ToolDefinitionLike;
