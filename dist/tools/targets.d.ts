/** Shared read-only identity checks before and after DSH approval. */
import { type GhOptions } from '../gh.js';
interface RestTarget {
    number: number;
    repository_url?: string;
    pull_request?: unknown;
    head?: {
        sha?: string;
        ref?: string;
    };
    base?: {
        ref?: string;
        repo?: {
            full_name?: string;
        };
    };
    node_id?: string;
    state?: string;
    draft?: boolean;
    merged?: boolean;
    mergeable?: boolean;
    mergeable_state?: string;
    updated_at?: string;
}
type Args = Record<string, unknown>;
/** gh follows repository redirects. Never carry a write grant across a rename or transfer. */
export declare function readRepositoryTarget(repo: string, opts: GhOptions): Promise<{
    full_name: string;
    default_branch?: string;
    id?: number;
    allow_forking?: boolean;
}>;
/** Mirror the panel's known blockers, including states where GitHub still says mergeable=true. */
export declare function canMerge(pr: RestTarget): boolean;
/** Match the complete REST origin and path, including the GHES API prefix. */
export declare function matchesRepository(url: unknown, repo: string, host?: string): boolean;
export declare function matchesTarget(data: Partial<RestTarget>, kind: 'issue' | 'pr', repo: string, host?: string): boolean;
export declare function readTarget<T extends object = object>(kind: 'issue' | 'pr', args: Args, opts: GhOptions): Promise<RestTarget & T>;
/** GraphQL node IDs are global. A thread may not expand an approval beyond the named PR. */
export declare function verifyThreadTarget(args: Args, opts: GhOptions): Promise<void>;
export {};
