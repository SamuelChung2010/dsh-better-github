/** Cordis host half. All host services are acquired through the calling scope. */
import { type PluginConfig } from './config.js';
import { registerApprovalGate } from './approval.js';
import { type Connection } from './routes.js';
import { registerPrompt } from './prompt.js';
export declare const name = "dsh-better-github";
export declare const inject: string[];
interface WebContext {
    connection: Connection;
    get(key: 'workspaceRegistry'): unknown;
    effect(fn: () => () => void, label: string): unknown;
}
type HostContext = Parameters<typeof registerApprovalGate>[0] & Parameters<typeof registerPrompt>[0] & {
    tools: {
        register(tool: unknown): void;
    };
    get?: (name: string) => unknown;
    inject(deps: ['connection'], fn: (web: WebContext) => void): unknown;
    effect(fn: () => () => void, label: string): unknown;
};
export declare function apply(ctx: HostContext, config?: PluginConfig): void;
export {};
