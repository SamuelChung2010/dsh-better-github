import type { RateLimitValue } from './types.js';
/** A failed or unusable `gh` invocation. */
export declare class GhError extends Error {
    readonly code: string;
    readonly exitCode: number | null;
    readonly stderr: string;
    constructor(code: string, message: string, exitCode?: number | null, stderr?: string);
}
/** Options shared by every `gh` invocation. */
export interface GhOptions {
    /** Token injected as `GH_TOKEN`; omit to let `gh` use its own login. */
    token?: string;
    /** Target host; `github.com` is the default and omits `GH_HOST`. */
    host?: string;
    signal?: AbortSignal;
    timeoutMs?: number;
    /** Bytes written to the child's stdin (for `gh api --input -`). */
    input?: string;
    /** Cap on captured stdout bytes. */
    maxBytes?: number;
}
/** One captured `gh` invocation. */
export interface GhResult {
    stdout: string;
    stderr: string;
    code: number;
}
/** The web origin for a host (`https://github.com`). */
export declare function webBase(host: string): string;
/** The REST API origin for a host. */
export declare function apiBase(host: string): string;
/**
 * Replace known secrets and any token-shaped text with a marker.
 * @param text - captured output or an error message.
 * @param secrets - additional exact secrets to remove.
 * @returns redacted text.
 */
export declare function redact(text: string, secrets?: Array<string | undefined>): string;
/**
 * Run `gh` and capture its output.
 *
 * A missing binary becomes a `gh-missing` error; a non-zero exit is returned
 * to the caller (some commands, such as `gh pr checks`, exit non-zero while
 * still reporting useful data).
 * @param args - arguments after the binary name.
 * @param opts - token, host, cancellation, timeout, and stdin.
 * @returns captured stdout/stderr and the exit code.
 */
export declare function runGh(args: string[], opts?: GhOptions): Promise<GhResult>;
/**
 * Run `gh` and parse its stdout as JSON.
 * @param args - arguments after the binary name.
 * @param opts - invocation options.
 * @returns the parsed JSON value.
 */
export declare function ghJson<T>(args: string[], opts?: GhOptions): Promise<T>;
/** Options for one `gh api` call. */
export interface ApiOptions extends GhOptions {
    method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
    body?: unknown;
    /** Follow pagination and flatten the resulting arrays. */
    paginate?: boolean;
    /** JQ expression applied by `gh`. */
    jq?: string;
}
/**
 * Call a GitHub REST endpoint through `gh api`.
 * @param path - endpoint path relative to the API root (`repos/o/r`).
 * @param opts - method, body, pagination, and invocation options.
 * @returns the parsed response body.
 */
export declare function ghApi<T>(path: string, opts?: ApiOptions): Promise<T>;
/**
 * Call the GitHub GraphQL API through `gh api graphql`.
 * @param query - the GraphQL document.
 * @param variables - GraphQL variables.
 * @param opts - invocation options.
 * @returns the `data` member of the response.
 */
export declare function ghGraphql<T>(query: string, variables?: Record<string, unknown>, opts?: GhOptions): Promise<T>;
/**
 * Read the REST rate limit through `gh api`.
 * @param opts - invocation options.
 * @returns remaining requests and the reset epoch, or nulls when unavailable.
 */
export declare function readRateLimit(opts?: GhOptions): Promise<RateLimitValue>;
