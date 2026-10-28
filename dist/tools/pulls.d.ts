import type { ToolDefinitionLike } from '../types.js';
import { type ToolRuntime } from './shared.js';
/**
 * `gh_pr` — read a pull request with its files, diff, checks, reviews, and review threads.
 * @param runtime - plugin runtime.
 * @returns the tool definition.
 */
export declare function prTool(runtime: ToolRuntime): ToolDefinitionLike;
/**
 * `gh_pr_create` — open a pull request.
 * @param runtime - plugin runtime.
 * @returns the tool definition.
 */
export declare function prCreateTool(runtime: ToolRuntime): ToolDefinitionLike;
/**
 * `gh_pr_update` — edit a pull request, toggle draft state, or change reviewers and labels.
 * @param runtime - plugin runtime.
 * @returns the tool definition.
 */
export declare function prUpdateTool(runtime: ToolRuntime): ToolDefinitionLike;
/**
 * `gh_pr_review` — submit a review or resolve/unresolve a review thread.
 * @param runtime - plugin runtime.
 * @returns the tool definition.
 */
export declare function prReviewTool(runtime: ToolRuntime): ToolDefinitionLike;
/**
 * `gh_pr_comment` — add a conversation comment to a pull request.
 * @param runtime - plugin runtime.
 * @returns the tool definition.
 */
export declare function prCommentTool(runtime: ToolRuntime): ToolDefinitionLike;
/**
 * `gh_pr_merge` — merge a pull request.
 * @param runtime - plugin runtime.
 * @returns the tool definition.
 */
export declare function prMergeTool(runtime: ToolRuntime): ToolDefinitionLike;
/**
 * `gh_issue` — read an issue with its comments.
 * @param runtime - plugin runtime.
 * @returns the tool definition.
 */
export declare function issueTool(runtime: ToolRuntime): ToolDefinitionLike;
/**
 * `gh_issue_create` — open an issue.
 * @param runtime - plugin runtime.
 * @returns the tool definition.
 */
export declare function issueCreateTool(runtime: ToolRuntime): ToolDefinitionLike;
/**
 * `gh_issue_update` — edit an issue, its labels/assignees, or add a comment.
 * @param runtime - plugin runtime.
 * @returns the tool definition.
 */
export declare function issueUpdateTool(runtime: ToolRuntime): ToolDefinitionLike;
