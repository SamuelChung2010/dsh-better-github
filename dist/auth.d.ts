import type { ResolvedConfig } from './config.js';
import type { AuthRecord, DeviceFlowPoll, DeviceFlowStart, ResolvedAuth, TokenCheck, TokenType } from './types.js';
/**
 * Resolve the credential file path.
 * @returns the absolute path under the DSH home directory.
 */
export declare function authFilePath(): string;
/**
 * Persist and load the credential record.
 *
 * The DSH credentials seam is preferred because it keeps the record with the
 * deployment's other secrets; a filesystem record is the portable fallback
 * when the seam is absent or rejects the plugin-owned key.
 */
export declare class AuthStore {
    #private;
    constructor(ctx: {
        get?: (name: string) => unknown;
    } | undefined, config: ResolvedConfig);
    /**
     * Load the stored record.
     * @returns the record, or null when nothing is stored.
     */
    load(): Promise<AuthRecord | null>;
    /**
     * Store a record and prime the resolution cache.
     * @param record - the credential to persist.
     */
    save(record: AuthRecord): Promise<void>;
    /** Remove the stored record from every backend. */
    clear(): Promise<void>;
    /** Drop the in-memory cache so the next resolution re-reads storage. */
    invalidate(): void;
    /**
     * Resolve the credential in configured order.
     * @returns the record and its source, or null when nothing is available.
     */
    resolve(): Promise<ResolvedAuth | null>;
}
/** One host entry as `gh auth status --json hosts` reports it. */
export interface GhHostStatus {
    state?: string;
    active?: boolean;
    host?: string;
    login?: string;
    tokenSource?: string;
    scopes?: string;
    gitProtocol?: string;
    error?: string;
}
/**
 * Read `gh auth status --json hosts`.
 * @param host - the host to inspect.
 * @returns the parsed status, or null when `gh` is missing or fails.
 */
export declare function ghAuthStatus(host: string): Promise<{
    hosts?: Record<string, GhHostStatus[]>;
} | null>;
/**
 * Validate a token against the GitHub REST API.
 * @param token - the credential to test.
 * @param host - the target host.
 * @returns the login and granted scopes, or a failure description.
 */
export declare function validateToken(token: string, host: string): Promise<TokenCheck>;
/**
 * Build a record from a validated token.
 * @param token - the credential.
 * @param host - the target host.
 * @param tokenType - how the token was obtained.
 * @param check - the validation result.
 * @returns the record to store.
 */
export declare function recordFromToken(token: string, host: string, tokenType: TokenType, check: TokenCheck): AuthRecord;
/** A live OAuth device-flow session. */
export declare class DeviceFlowSession {
    #private;
    /** The user-facing half: code, verification URL, and lifetime. */
    readonly start: DeviceFlowStart;
    constructor(clientId: string, host: string, scopes: string[], start: DeviceFlowStart, deviceCode: string);
    /** Milliseconds the caller should wait between polls. */
    get intervalMs(): number;
    /**
     * Poll once for the token.
     * @returns the current state of the flow.
     */
    poll(): Promise<DeviceFlowPoll>;
}
/**
 * Start an OAuth device-flow login.
 * @param options - client id, host, and requested scopes.
 * @returns a session whose `start` carries the code to show the user.
 */
export declare function startDeviceFlow(options: {
    clientId: string;
    host: string;
    scopes: string[];
}): Promise<DeviceFlowSession>;
