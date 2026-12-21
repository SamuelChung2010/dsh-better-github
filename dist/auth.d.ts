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
    /** Share concurrent probes. Only cancel the process when its last caller leaves. */
    status(signal?: AbortSignal, refresh?: boolean): Promise<AuthStatus>;
    invalidate(): void;
    dispose(): void;
}
