/**
 * Shared helpers for the model-facing tool surface.
 * @module dsh-github/tools/shared
 */
import type { AuthRecord, ContentBlock, JsonSchema, ResolvedAuth, ToolErrorValue, ToolExecutionLike } from '../types.js';
import type { ResolvedConfig } from '../config.js';
import type { AuthStore } from '../auth.js';
/** Canonical success schema shared by every tool (each success carries `status: 'ok'`). */
export declare const OK_SCHEMA: JsonSchema;
/** Canonical error schema shared by every tool. */
export declare const ERROR_SCHEMA: JsonSchema;
/** Canonical output declaration shared by every tool. */
export declare const OUTPUT: {
    schema: {
        oneOf: JsonSchema[];
    };
    render: (_args: Record<string, unknown>, value: unknown) => ContentBlock[];
};
/**
 * Build a canonical error value.
 * @param code - stable machine code.
 * @param message - what failed.
 * @param guidance - how to fix it.
 * @returns the error value.
 */
export declare function err(code: string, message: string, guidance?: string): ToolErrorValue;
/**
 * One text content block.
 * @param text - model-facing text.
 * @returns the content block list.
 */
export declare function text(text: string): ContentBlock[];
/** Render a canonical error, or fall back to pretty JSON. */
export declare function renderValue(value: unknown): ContentBlock[];
/**
 * Cap a string and report whether it was cut.
 * @param value - source text.
 * @param max - maximum characters.
 * @returns the possibly truncated text.
 */
export declare function cap(value: string, max: number): string;
/** Services and configuration a tool body runs against. */
export interface ToolRuntime {
    config: ResolvedConfig;
    store: AuthStore;
    /** Resolve the working directory for this call. */
    workspaceDir(exec: ToolExecutionLike): Promise<string>;
    /** Resolve the credential for this call. */
    auth(exec: ToolExecutionLike): Promise<ResolvedAuth | null>;
}
/**
 * Read the session workspace directory when the execution exposes it.
 * @param exec - the tool execution.
 * @returns the session cwd, or null.
 */
export declare function sessionCwd(exec: ToolExecutionLike): string | null;
/**
 * Build a runtime bound to the plugin instance.
 * @param config - resolved plugin configuration.
 * @param store - credential store.
 * @returns the tool runtime.
 */
export declare function createRuntime(config: ResolvedConfig, store: AuthStore): ToolRuntime;
/** A repository resolution outcome. */
export type RepoResolution = {
    ok: true;
    repo: string;
    source: 'argument' | 'workspace';
} | {
    ok: false;
    error: ToolErrorValue;
};
/**
 * Resolve `owner/repo` from an argument or the workspace remote.
 * @param runtime - the tool runtime.
 * @param exec - the tool execution.
 * @param explicit - the model-supplied `repo` argument.
 * @returns the repository or a structured error.
 */
export declare function resolveRepo(runtime: ToolRuntime, exec: ToolExecutionLike, explicit: unknown): Promise<RepoResolution>;
/** A resolved credential or a structured error. */
export type AuthResolution = {
    ok: true;
    auth: AuthRecord;
    source: ResolvedAuth['source'];
} | {
    ok: false;
    error: ToolErrorValue;
};
/**
 * Require a credential for a call.
 * @param runtime - the tool runtime.
 * @param exec - the tool execution.
 * @returns the credential or a login-guidance error.
 */
export declare function requireAuth(runtime: ToolRuntime, exec: ToolExecutionLike): Promise<AuthResolution>;
/** Read a required string argument. */
export declare function requiredString(args: Record<string, unknown>, key: string): string | null;
/** Read an optional string argument. */
export declare function optionalString(args: Record<string, unknown>, key: string): string | undefined;
/** Read an optional positive integer argument. */
export declare function optionalInt(args: Record<string, unknown>, key: string, fallback: number, max: number): number;
/** Read an optional boolean argument. */
export declare function optionalBool(args: Record<string, unknown>, key: string): boolean;
/** Encode a repository-relative path for a REST URL. */
export declare function encodePath(path: string): string;
