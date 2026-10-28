/**
 * The write-approval gate.
 *
 * Every mutating tool asks the human through the host's approval seam before
 * it runs. The gate is a `tools/pre-execute` waterfall listener: it returns
 * `ask`, `deny`, or delegates with `next()`. Actions outside `allowedActions`
 * are denied before any prompt, and a deployment with no answerer fails closed
 * in the host itself.
 * @module dsh-github/approval
 */
import type { ResolvedConfig } from './config.js';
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
