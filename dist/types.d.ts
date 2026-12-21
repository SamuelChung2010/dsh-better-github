/**
 * Shared wire and plugin types.
 *
 * The plugin deliberately has **no runtime dependency** on `@deepseek-ai/*`
 * packages: a profile install does not hand the official packages to a
 * third-party plugin, so a runtime import of one can fail to resolve. Tool
 * definitions therefore use the documented raw JSON-Schema form of the tool
 * registry instead of `defineTool`, and every structure below mirrors that
 * contract structurally.
 * @module dsh-better-github/types
 */
/** One model-facing content block. */
export interface ContentBlock {
    type: 'text';
    text: string;
}
/** A JSON Schema node, as the tool registry accepts for raw definitions. */
export type JsonSchema = Record<string, unknown>;
/** The execution view a tool body receives. */
export interface ToolExecutionLike {
    readonly signal: AbortSignal;
    readonly agent?: unknown;
    readonly token?: symbol;
}
/** The tool definition shape `ctx.tools.register()` accepts. */
export interface ToolDefinitionLike {
    name: string;
    description: string;
    parameters: JsonSchema;
    output: {
        schema: JsonSchema;
        render(args: Record<string, unknown>, value: unknown): ContentBlock[];
    };
    execute(args: Record<string, unknown>, exec: ToolExecutionLike): Promise<unknown>;
    isConcurrencySafe?(args: Record<string, unknown>): boolean;
    timeoutMs?: number;
}
/** GitHub hosts this plugin can talk to. */
export type GithubHost = string;
/** Public account metadata. All credentials stay with the GitHub CLI. */
export interface AuthRecord {
    host: GithubHost;
    login: string;
    scopes: string[];
}
/** The identity gh will use. Environment credentials override stored logins. */
export interface ResolvedAuth {
    record: AuthRecord;
    source: 'gh' | 'env';
}
/** Canonical tool error value. */
export interface ToolErrorValue {
    status: 'error';
    code: string;
    message: string;
    guidance?: string;
}
/** Rate-limit facts attached to results where available. */
export interface RateLimitValue {
    remaining: number | null;
    resetAt: number | null;
}
