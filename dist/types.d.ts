/**
 * Shared wire and plugin types.
 *
 * The plugin deliberately has **no runtime dependency** on `@deepseek-ai/*`
 * packages: a profile install does not hand the official packages to a
 * third-party plugin, so a runtime import of one can fail to resolve. Tool
 * definitions therefore use the documented raw JSON-Schema form of the tool
 * registry instead of `defineTool`, and every structure below mirrors that
 * contract structurally.
 * @module dsh-github/types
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
    timeoutMs?: number;
}
/** GitHub hosts this plugin can talk to. */
export type GithubHost = string;
/** How the stored credential was obtained. */
export type TokenType = 'oauth' | 'pat' | 'gh';
/** The durable credential record. Never leaves the host half. */
export interface AuthRecord {
    version: 1;
    host: GithubHost;
    login: string;
    token: string;
    tokenType: TokenType;
    scopes: string[];
    obtainedAt: string;
    refreshToken?: string;
    expiresAt?: string;
}
/** A resolved credential plus where it came from. */
export interface ResolvedAuth {
    record: AuthRecord;
    source: 'stored' | 'gh' | 'env';
}
/** Non-fatal outcome of validating a token against GitHub. */
export interface TokenCheck {
    ok: boolean;
    login?: string;
    scopes?: string[];
    message?: string;
    status?: number;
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
/** Device-flow session shown to the browser half. */
export interface DeviceFlowStart {
    userCode: string;
    verificationUri: string;
    expiresIn: number;
    interval: number;
}
/** One poll of a device-flow session. */
export type DeviceFlowPoll = {
    status: 'pending';
} | {
    status: 'slow_down';
} | {
    status: 'expired';
} | {
    status: 'denied';
} | {
    status: 'success';
    token: string;
    scopes: string[];
} | {
    status: 'error';
    message: string;
};
