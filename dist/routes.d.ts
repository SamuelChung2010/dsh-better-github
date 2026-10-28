import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AuthStore } from './auth.js';
import type { ResolvedConfig } from './config.js';
/** Route prefix owned by this plugin. */
export declare const ROUTE_PREFIX = "/dsh-github";
/** The web server seam this plugin consumes. */
interface WebServerLike {
    register(spec: {
        kind: 'exact' | 'prefix';
        path: string;
        handler: (req: IncomingMessage, res: ServerResponse) => void;
    }): () => void;
}
/** Services and state the routes need. */
export interface RouteDeps {
    config: ResolvedConfig;
    store: AuthStore;
    /** Cached `gh` availability probe. */
    ghProbe: () => Promise<{
        installed: boolean;
        authenticated: boolean;
        login: string;
    }>;
}
/**
 * Register the plugin's HTTP routes.
 * @param ctx - plugin context exposing `webServer`.
 * @param deps - configuration, credential store, and the gh probe.
 * @returns the effect disposer.
 */
export declare function registerRoutes(ctx: {
    webServer: WebServerLike;
}, deps: RouteDeps): () => void;
/**
 * Probe the GitHub CLI once and cache the answer briefly.
 * @param host - the configured host.
 * @returns install/authentication facts for the login panel.
 */
export declare function createGhProbe(host: string): () => Promise<{
    installed: boolean;
    authenticated: boolean;
    login: string;
}>;
export {};
