export interface WorkspaceInfo {
    repo: string | null;
    host: string | null;
    branch: string | null;
    remote: string | null;
}
export interface GitResult {
    stdout: string;
    stderr: string;
    code: number;
}
/** Parse only direct remote identities. No local paths, URL rewrites or dot segments. */
export declare function parseRepoFromUrl(url: string): {
    host: string;
    repo: string;
} | null;
/** Reject options, refspecs, magic revisions and visually ambiguous ref names. */
export declare function isBranch(branch: string): boolean;
interface GitOptions {
    signal?: AbortSignal;
    timeoutMs?: number;
    /** Enables only the isolated bare checkout's GitHub credential helper. */
    pushHost?: string;
    /** Clones run from an exclusively reserved empty directory. */
    cloneHost?: string;
    objectDirectory?: string;
}
/** Capture bounded output. CLI arguments are passed directly, without a shell. */
export declare function runGit(cwd: string, args: string[], options?: GitOptions): Promise<GitResult>;
/** Command-line-only settings. Never save the helper or credentials in a checkout. */
export declare function gitTransportArgs(): string[];
/** Resolve the current branch, then prefer origin, upstream, or one unambiguous repository. */
export declare function readWorkspace(cwd: string, signal?: AbortSignal, host?: string): Promise<WorkspaceInfo>;
export interface PushPlan {
    host: string;
    repo: string;
    remote: string;
    branch: string;
    sha: string;
    lease?: string;
}
export interface PushRequest {
    cwd: string;
    host: string;
    remote?: string;
    branch?: string;
    force?: boolean;
    signal?: AbortSignal;
}
/** Resolve an exact source and target for the approval card. No network calls. */
export declare function preparePush(options: PushRequest): Promise<PushPlan>;
/**
 * Push the approved commit through an isolated bare repository. The workspace's
 * hooks, URL rewrites and credential configuration must never see gh credentials.
 * This does not set a local upstream, push tags or modify the checkout.
 */
export declare function pushBranch(plan: PushPlan, cwd: string, signal: AbortSignal, timeoutMs: number): Promise<void>;
export {};
