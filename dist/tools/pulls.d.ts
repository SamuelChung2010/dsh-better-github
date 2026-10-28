import type { ToolDefinitionLike, ToolErrorValue } from '../types.js';
import { type ToolRuntime } from './shared.js';
/**
 * `gh_pr` — list pull requests or read one with its files, diff, checks, reviews, and threads.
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
/** One inline review comment attached to a review. */
export interface ReviewCommentInput {
    path: string;
    body: string;
    line: number;
    side: 'LEFT' | 'RIGHT';
    startLine?: number;
}
/** Outcome of validating the `comments` argument. */
export type ReviewCommentsResult = {
    ok: true;
    comments: ReviewCommentInput[];
} | {
    ok: false;
    error: ToolErrorValue;
};
/**
 * Validate the inline `comments` argument of `gh_pr_review`.
 *
 * The GitHub review endpoint takes inline comments as `{ path, body, line, side }`
 * entries on the same request, so one call produces a review with all of them.
 * @param raw - the raw argument value.
 * @returns normalized comments, or a canonical error value.
 */
export declare function parseReviewComments(raw: unknown): ReviewCommentsResult;
/**
 * `gh_pr_review` — submit a review (optionally with inline comments) or resolve/unresolve a thread.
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
