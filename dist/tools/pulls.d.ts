import type { ToolDefinitionLike, ToolErrorValue } from '../types.js';
import { type ToolRuntime } from './shared.js';
export declare function prTool(runtime: ToolRuntime): ToolDefinitionLike;
export declare function issueTool(runtime: ToolRuntime): ToolDefinitionLike;
export declare function prCreateTool(runtime: ToolRuntime): ToolDefinitionLike;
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
 * Validate the inline `comments` argument of `bgh_pr_review`.
 *
 * The GitHub review endpoint takes inline comments as `{ path, body, line, side }`
 * entries on the same request, so one call produces a review with all of them.
 * @param raw - the raw argument value.
 * @returns normalized comments, or a canonical error value.
 */
export declare function parseReviewComments(raw: unknown): ReviewCommentsResult;
export declare function prReviewTool(runtime: ToolRuntime): ToolDefinitionLike;
export declare function prCommentTool(runtime: ToolRuntime): ToolDefinitionLike;
export declare function prMergeTool(runtime: ToolRuntime): ToolDefinitionLike;
export declare function issueCreateTool(runtime: ToolRuntime): ToolDefinitionLike;
export declare function issueUpdateTool(runtime: ToolRuntime): ToolDefinitionLike;
