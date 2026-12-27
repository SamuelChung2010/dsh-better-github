/** Transport-independent, owner-only Fetch route below DSH's authenticated /api. */
import type { AuthStore } from './auth.js';
import type { ResolvedConfig } from './config.js';
export declare const PANEL_ROUTE = "/api/dsh-better-github";
export interface Connection {
    fetch: {
        register(route: {
            path: string;
            methods: ['POST'];
            requestBody: 'streaming';
            fetch(request: Request): Promise<Response>;
        }): () => Promise<void>;
    };
}
interface RouteDeps {
    marks?: ReturnType<typeof import('./baselines.js').baselines>;
    changes?(): number;
    onWrite?(): void;
    config: ResolvedConfig;
    store: AuthStore;
    /** Workspace discovery only resolves registered IDs. Clone has a separate destination check. */
    workspacePath(id: string): string | undefined;
}
/** All route state belongs to one injection of the connection service. */
export declare function panelRoute({ config, marks, store, workspacePath, changes, onWrite }: RouteDeps): {
    fetch: (request: Request) => Promise<Response>;
    dispose(): void;
};
export {};
