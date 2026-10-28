/**
 * Plugin configuration.
 *
 * Hand-rolled validation keeps the package free of `@deepseek-ai/schemastery`
 * at runtime; the shape is a plain object the Cordis loader hands to `apply`.
 * @module dsh-github/config
 */
/** Where the plugin looks for a credential, in order. */
export type AuthSource = 'stored' | 'gh' | 'env';
/** Resolved configuration with defaults applied. */
export interface ResolvedConfig {
    /** GitHub host, `github.com` or a GitHub Enterprise hostname. */
    host: string;
    /** Credential lookup order. */
    authSources: AuthSource[];
    /** Environment variable consulted when `env` is in `authSources`. */
    tokenEnv: string;
    /** OAuth App client id used by the in-plugin device flow (public). */
    oauthClientId: string;
    /** OAuth scopes requested by the device flow. */
    oauthScopes: string[];
    /** Working directory used when a call does not name a repository. */
    workspaceDir: string;
    /** Write actions the approval gate allows at all. `['*']` allows every write. */
    allowedActions: string[];
    /** When true, write tools are denied outright and never registered. */
    readOnly: boolean;
    /** Cap on characters returned by a single read tool. */
    maxReadChars: number;
    /** Cap on characters of diff/patch content returned. */
    maxDiffChars: number;
    /** Timeout for one `gh` invocation. */
    commandTimeoutMs: number;
    /** When true, the login surface is registered in the Web client. */
    showLoginUi: boolean;
}
/** The raw config object as it appears in `cordis.yml`. */
export type PluginConfig = Partial<{
    host: string;
    authSources: AuthSource[];
    tokenEnv: string;
    oauthClientId: string;
    oauthScopes: string[];
    workspaceDir: string;
    allowedActions: string[];
    readOnly: boolean;
    maxReadChars: number;
    maxDiffChars: number;
    commandTimeoutMs: number;
    showLoginUi: boolean;
}>;
/**
 * Validate and default the plugin configuration.
 * @param raw - the config object from `cordis.yml`, possibly undefined.
 * @returns the resolved configuration.
 */
export declare function resolveConfig(raw: PluginConfig | undefined): ResolvedConfig;
