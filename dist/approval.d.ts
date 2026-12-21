/** Native DSH write policy and preflight. Reads pass through the host policy unchanged. */
import type { ResolvedConfig } from './config.js';
import { type ToolRuntime } from './tools/shared.js';
import type { ToolDefinitionLike, ToolExecutionLike } from './types.js';
export declare const WRITE_TOOLS: Set<string>;
export declare const MIXED_TOOLS: Set<string>;
type Args = Record<string, unknown>;
type Locale = 'en' | 'zh';
export declare function isMutatingCall(tool: string, args: Args): boolean;
export declare function actionAllowed(config: ResolvedConfig, action: string): boolean;
export declare function writeDenied(config: ResolvedConfig, tool: string): string | undefined;
/** Keep the action, identity, target, branch and risky flags before any untrusted text. */
export declare function approvalReason(tool: string, args: Args, locale?: Locale): string;
interface Execution extends ToolExecutionLike {
    name: string;
    arguments: Args;
}
type Decision = {
    kind: 'allow';
} | {
    kind: 'deny';
    reason: string;
} | {
    kind: 'cancel';
} | {
    kind: 'ask';
    reason: string;
    displayReason?: Record<Locale, string>;
};
type Host = {
    on(event: string, listener: (exec: Execution, next: () => Promise<Decision>) => Promise<Decision>): () => void;
};
interface PreparedWrite {
    args: Args;
    target: Args;
    name: string;
    login: string;
    runtime: ToolRuntime;
    lifecycle: AbortSignal;
}
export declare function takePreparedWrite(runtime: ToolRuntime, exec: ToolExecutionLike, name: string, args: Args): PreparedWrite | undefined;
export declare function registerApprovalGate(ctx: Host, runtime: ToolRuntime, tools: ToolDefinitionLike[]): () => void;
export {};
