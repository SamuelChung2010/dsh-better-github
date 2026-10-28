/**
 * `dsh-github` — GitHub for DeepSeek Harness.
 *
 * The host half owns the credential, the `gh` execution layer, the tool
 * surface, the write-approval gate, the login routes, and the model guidance.
 * The browser half (`lib/client.js`) renders the login button, overlay, and
 * settings card and talks to the routes registered here.
 * @module dsh-github
 */
import { resolveConfig } from './config.js';
import { AuthStore } from './auth.js';
import { createRuntime } from './tools/shared.js';
import { createTools, WRITE_TOOLS } from './tools/index.js';
import { registerApprovalGate } from './approval.js';
import { createGhProbe, registerRoutes } from './routes.js';
import { registerPrompt } from './prompt.js';
/** Cordis plugin name; also the profile row id. */
export const name = 'dsh-github';
/** The tool registry is the only hard requirement. */
export const inject = ['tools'];
/**
 * Activate the plugin.
 * @param ctx - plugin context.
 * @param config - raw plugin configuration from the profile.
 */
export function apply(ctx, config) {
    const resolved = resolveConfig(config);
    const store = new AuthStore(ctx, resolved);
    const runtime = createRuntime(resolved, store);
    for (const tool of createTools(runtime)) {
        if (resolved.readOnly && WRITE_TOOLS.has(tool.name))
            continue;
        ctx.tools.register(tool);
    }
    if (!resolved.readOnly) {
        ctx.effect(() => registerApprovalGate(ctx, resolved), 'dsh-github: approval gate');
    }
    ctx.effect(() => registerPrompt(ctx) ?? (() => { }), 'dsh-github: system prompt');
    if (resolved.showLoginUi) {
        ctx.effect(() => {
            let dispose;
            const unsubscribe = ctx.inject(['webServer'], (host) => {
                const webServer = host.webServer;
                if (webServer === undefined)
                    return;
                dispose = registerRoutes({ webServer }, { config: resolved, store, ghProbe: createGhProbe(resolved.host) });
            });
            return () => {
                dispose?.();
                unsubscribe();
            };
        }, 'dsh-github: login routes');
    }
    ctx.logger?.info?.(`dsh-github: ${resolved.readOnly ? 'read-only' : 'read/write'} tools ready for ${resolved.host}`);
}
//# sourceMappingURL=index.js.map