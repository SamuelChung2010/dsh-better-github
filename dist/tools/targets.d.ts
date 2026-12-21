/** Shared read-only identity checks before and after DSH approval. */
import { type GhOptions } from '../gh.js';
interface WriteTarget {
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
    updated_at?: string;
}
type Args = Record<string, unknown>;
export declare function readTarget(kind: 'issue' | 'pr', args: Args, opts: GhOptions): Promise<WriteTarget>;
/** GraphQL node IDs are global. A thread may not expand an approval beyond the named PR. */
export declare function verifyThreadTarget(args: Args, opts: GhOptions): Promise<void>;
export {};
