/** Issue and pull-request tools. Inputs to writes already include their approved targets. */
import { type GhOptions } from '../gh.js';
import type { ToolDefinitionLike, ToolErrorValue } from '../types.js';
import { type ToolRuntime } from './shared.js';
type Args = Record<string, unknown>;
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
/** Retargeting a PR can change the entire diff while preserving the head SHA. */
export declare function readRevision(args: Args, opts: GhOptions, merge: boolean): Promise<{
    nodeId: string | undefined;
    headSha: string;
    head: string;
    headRepo: string | undefined;
    base: string;
    author: string | undefined;
    mergeStatus: string | undefined;
}>;
export declare function prReviewTool(runtime: ToolRuntime): ToolDefinitionLike;
export declare function prCommentTool(runtime: ToolRuntime): ToolDefinitionLike;
export declare function prMergeTool(runtime: ToolRuntime): ToolDefinitionLike;
export declare function issueCreateTool(runtime: ToolRuntime): ToolDefinitionLike;
export declare function issueUpdateTool(runtime: ToolRuntime): ToolDefinitionLike;
export {};
