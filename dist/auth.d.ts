import type { ResolvedConfig } from './config.js';
import type { ResolvedAuth } from './types.js';
export interface AuthStatus {
    login: string | null;
    accounts: string[];
    source: ResolvedAuth['source'] | null;
    scopes: string[];
}
export declare class AuthStore {
    #private;
    private readonly config;
    constructor(_ctx: unknown, config: ResolvedConfig);
    resolve(signal?: AbortSignal): Promise<ResolvedAuth | null>;
    /** Live reads share an in-flight check, confirmation always starts one after approval. */
    status(signal?: AbortSignal, refresh?: boolean | 'live'): Promise<AuthStatus>;
    invalidate(): void;
    dispose(): void;
}
