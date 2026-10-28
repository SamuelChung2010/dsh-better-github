/**
 * The write-approval gate.
 *
 * Every mutating call asks the human through the host's approval seam before
 * it runs. The gate is a `tools/pre-execute` waterfall listener: it returns
 * `ask`, `deny`, or delegates with `next()`. Actions outside `allowedActions`
 * are denied before any prompt, and a deployment with no answerer fails closed
 * in the host itself. Tools that mix reads and writes (`gh_workflow`,
 * `gh_api`) are classified by their arguments, so reading CI logs never
 * prompts.
 * @module dsh-gh/approval
 */
import type { ResolvedConfig } from './config.js';
/** `gh_workflow` actions that only read and never need approval. */
export declare const WORKFLOW_READ_ACTIONS: ReadonlySet<string>;
/**
 * Whether a tool call changes GitHub state.
 *
 * Most tools are wholly read-only or wholly mutating, but two are mixed:
 * `gh_workflow` only mutates for `rerun` and `dispatch`, and `gh_api` only
 * mutates for a method other than GET/HEAD. Classifying by argument keeps a
 * read of CI logs from raising a write prompt, and keeps a read-only
 * deployment able to inspect Actions.
 * @param tool - the tool name.
 * @param args - the call arguments.
 * @returns true when the call needs the approval gate.
 */
export declare function isMutatingCall(tool: string, args: Record<string, unknown>): boolean;
/** A permissive structural view of the tool execution. */
interface ExecutionLike {
    name: string;
    arguments: Record<string, unknown>;
    agent?: unknown;
}
/** The decision a pre-execute listener returns. */
type Decision = {
    kind: 'allow';
} | {
    kind: 'deny';
    reason: string;
} | {
    kind: 'ask';
    reason: string;
};
/**
 * Whether the configured allowlist permits an action.
 * @param config - plugin configuration.
 * @param action - the action name.
 * @returns true when `*` or the action itself is listed.
 */
export declare function actionAllowed(config: ResolvedConfig, action: string): boolean;
/**
 * Human-readable reason for one write prompt.
 * @param tool - tool name.
 * @param args - the frozen call arguments.
 * @returns the reason shown in the approval card.
 */
export declare function approvalReason(tool: string, args: Record<string, unknown>): string;
/**
 * Register the approval gate.
 * @param ctx - plugin context.
 * @param config - plugin configuration.
 * @returns the effect disposer.
 */
export declare function registerApprovalGate(ctx: {
    on: (event: string, listener: (exec: ExecutionLike, next: () => Promise<Decision>) => Promise<Decision>) => () => void;
}, config: ResolvedConfig): () => void;
export {};
