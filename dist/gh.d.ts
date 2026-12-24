import type { RateLimitValue } from './types.js';
export interface GhOptions {
    host?: string;
    signal?: AbortSignal;
    timeoutMs?: number;
    input?: string;
    /** Hard output bound, in bytes. Never parse or return partial JSON. */
    maxBytes?: number;
    logTailChars?: number;
}
export interface GhResult {
    truncated?: boolean;
    stdout: string;
    stderr: string;
    code: number;
}
export interface ApiOptions extends GhOptions {
    method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
    body?: unknown;
    /** Only use for small, bounded collections. Prefer explicit per_page/page. */
    paginate?: boolean;
    /** Only supply a fixed expression owned by this plugin. */
    jq?: string;
}
export declare class GhError extends Error {
    readonly code: string;
    readonly exitCode: number | null;
    readonly stderr: string;
    constructor(code: string, message: string, exitCode?: number | null, stderr?: string);
}
/** Include enterprise managed users, and app identities in account output. */
export declare function isLogin(login: string): boolean;
export declare function isRepository(repo: string): boolean;
export declare function webBase(host: string): string;
export declare function apiBase(host: string): string;
/** Remove known credentials, login-bearing URLs, bearer headers and signed links. */
export declare function redact(text: string, secrets?: Array<string | undefined>): string;
/** Classify stderr without forwarding server bodies, user paths or proxy diagnostics. */
export declare function ghFailure(result: GhResult, fallback?: string): GhError;
/** For local git inspection, set includeCredential=false even if gh is signed in. */
export declare function childEnv(host: string, includeCredential?: boolean): NodeJS.ProcessEnv;
/**
 * Nonzero exits can carry useful JSON (e.g. gh pr checks). Keep such results
 * intact for callers. Fail early for cancellation, timeout or output overflow.
 */
export declare function runGh(args: string[], opts?: GhOptions): Promise<GhResult>;
export declare function ghJson<T>(args: string[], opts?: GhOptions): Promise<T>;
export declare function ghApi<T>(path: string, opts?: ApiOptions): Promise<T>;
export declare function ghGraphql<T>(query: string, variables?: Record<string, unknown>, opts?: GhOptions): Promise<T>;
export declare function readRateLimit(opts?: GhOptions): Promise<RateLimitValue>;
