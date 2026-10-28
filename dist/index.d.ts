/**
 * `dsh-github` — GitHub for DeepSeek Harness.
 *
 * The host half owns the credential, the `gh` execution layer, the tool
 * surface, the write-approval gate, the login routes, and the model guidance.
 * The browser half (`lib/client.js`) renders the login button, overlay, and
 * settings card and talks to the routes registered here.
 * @module dsh-github
 */
import { type PluginConfig } from './config.js';
/** Cordis plugin name; also the profile row id. */
export declare const name = "dsh-github";
/** The tool registry is the only hard requirement. */
export declare const inject: string[];
/** Structural view of the services this plugin optionally consumes. */
interface HostContext {
    tools: {
        register(tool: unknown): void;
    };
    get?: (name: string) => unknown;
    logger?: {
        info?: (message: string) => void;
        warn?: (message: string) => void;
    };
    inject: (deps: string[], fn: (ctx: any) => void) => () => void;
    effect: (fn: () => (() => void) | void, label: string) => void;
    on: (event: string, listener: (...args: any[]) => unknown) => () => void;
    webServer?: any;
}
/**
 * Activate the plugin.
 * @param ctx - plugin context.
 * @param config - raw plugin configuration from the profile.
 */
export declare function apply(ctx: HostContext, config?: PluginConfig): void;
export {};
