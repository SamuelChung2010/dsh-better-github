/** Validation at the Cordis configuration boundary. */
export interface ResolvedConfig {
    /** A single trusted GitHub host. No model or browser input can override it. */
    host: string;
    /** Fallback when DSH does not expose a session workspace. */
    workspaceDir: string;
    /** An empty list denies all writes. ['*'] permits writes subject to approval. */
    allowedActions: string[];
    readOnly: boolean;
    maxReadChars: number;
    maxDiffChars: number;
    commandTimeoutMs: number;
}
export type PluginConfig = Partial<ResolvedConfig>;
/** Accept HTTPS links to a host root, never userinfo, flags, paths or query strings. */
export declare function githubHost(value: unknown): string;
export declare function resolveConfig(raw?: PluginConfig): ResolvedConfig;
