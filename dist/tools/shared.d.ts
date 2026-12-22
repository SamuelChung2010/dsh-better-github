/** Shared contracts for DSH's raw JSON Schema tool registry. */
import type { AuthRecord, ContentBlock, JsonSchema, ResolvedAuth, ToolErrorValue, ToolExecutionLike } from '../types.js';
import type { ResolvedConfig } from '../config.js';
import type { AuthStore } from '../auth.js';
export declare const OUTPUT: {
    schema: {
        oneOf: ({
            type: string;
            properties: {
                status: {
                    type: string;
                    const: string;
                };
                code?: undefined;
                message?: undefined;
                guidance?: undefined;
            };
            required: string[];
            additionalProperties?: undefined;
        } | {
            type: string;
            additionalProperties: boolean;
            properties: {
                status: {
                    type: string;
                    const: string;
                };
                code: {
                    type: string;
                };
                message: {
                    type: string;
                };
                guidance: {
                    type: string;
                };
            };
            required: string[];
        })[];
    };
    render(_args: Record<string, unknown>, value: unknown): ContentBlock[];
};
export declare function err(code: string, message: string, guidance?: string): ToolErrorValue;
export declare function cap(value: string, max: number): string;
/** JSON string length excluding the two quotation marks in the model's output. */
export declare function encodedLength(text: string): number;
/** Largest prefix (or log tail) within the serialized budget, without splitting a surrogate pair. */
export declare function encodedSlice(text: string, budget: number, tail?: boolean): string;
/**
 * Keep every row and continuation token. Share the remaining budget across expandable
 * text, preserving short comments before long descriptions. If identifiers and
 * metadata alone cannot fit, ask for a smaller page instead of skipping entries.
 * File content has its own line/column cursor and must never be clipped here.
 */
export declare function boundedResult(raw: unknown, max: number): unknown;
export interface ToolRuntime {
    onWrite?: () => void;
    config: ResolvedConfig;
    store: AuthStore;
    lifetime?: AbortSignal;
    workspaceDir(exec: ToolExecutionLike): Promise<string>;
    auth(exec: ToolExecutionLike): Promise<ResolvedAuth | null>;
}
type Host = {
    get?: (name: string) => unknown;
};
export declare function createRuntime(config: ResolvedConfig, store: AuthStore, ctx?: Host, lifetime?: AbortSignal): ToolRuntime;
export declare function withLifetime(runtime: ToolRuntime, exec: ToolExecutionLike): ToolExecutionLike;
export type RepoResolution = {
    ok: true;
    repo: string;
    source: 'argument' | 'workspace';
} | {
    ok: false;
    error: ToolErrorValue;
};
export declare function resolveRepo(runtime: ToolRuntime, exec: ToolExecutionLike, explicit: unknown): Promise<RepoResolution>;
type AuthResolution = {
    ok: true;
    auth: AuthRecord;
    source: ResolvedAuth['source'];
} | {
    ok: false;
    error: ToolErrorValue;
};
export declare function requireAuth(runtime: ToolRuntime, exec: ToolExecutionLike): Promise<AuthResolution>;
/** Keep whitespace in Markdown and file contents. */
export declare function requiredString(args: Record<string, unknown>, key: string): string | null;
export declare function optionalString(args: Record<string, unknown>, key: string): string | undefined;
export declare function optionalInt(args: Record<string, unknown>, key: string, fallback: number, max: number): number;
export declare function optionalBool(args: Record<string, unknown>, key: string): boolean;
export declare function parameters(properties: JsonSchema, required?: string[]): JsonSchema;
export declare const repoField: {
    type: string;
    description: string;
};
export declare const pageFields: {
    page: {
        type: string;
        description: string;
    };
    limit: {
        type: string;
        description: string;
    };
};
export declare function pagination(args: Record<string, unknown>): {
    page: number;
    limit: number;
    query: string;
    slice<T>(items: T[]): T[];
    meta(count: number, total?: number): {
        nextPage?: number | undefined;
        count: number;
        page: number;
    };
};
export declare function isRepoPath(path: string): boolean;
/**
 * DSH validates parameters in defineTool(), but raw definitions receive the caller's JSON.
 * Validate the exact subset our schemas use, including nested review/file entries, before
 * resolving a repository, asking for approval or invoking a CLI.
 */
export declare function invalidArguments(schema: JsonSchema, value: unknown, name?: string): string | undefined;
export {};
