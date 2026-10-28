/** What the workspace checkout says about its repository. */
export interface WorkspaceInfo {
    /** `owner/repo`, when a GitHub remote could be parsed. */
    repo: string | null;
    /** The remote host, when parsed. */
    host: string | null;
    /** The current branch, or null in detached HEAD. */
    branch: string | null;
    /** The raw `origin` URL. */
    remoteUrl: string | null;
}
/** One captured git invocation. */
export interface GitResult {
    stdout: string;
    stderr: string;
    code: number;
}
/**
 * Parse a git remote URL into host and `owner/repo`.
 * @param url - an https, ssh, or scp-style remote URL.
 * @returns the parsed identity, or null for a non-GitHub or local remote.
 */
export declare function parseRepoFromUrl(url: string): {
    host: string;
    repo: string;
} | null;
/**
 * Run one git command in a directory.
 * @param cwd - the working directory.
 * @param args - arguments after `git`.
 * @param options - cancellation and extra environment.
 * @returns captured output and the exit code.
 */
export declare function runGit(cwd: string, args: string[], options?: {
    signal?: AbortSignal;
    env?: NodeJS.ProcessEnv;
    timeoutMs?: number;
}): Promise<GitResult>;
/**
 * Read the repository identity and branch of a checkout.
 * @param cwd - the checkout directory.
 * @param signal - cancellation.
 * @returns what could be determined; unknown fields are null.
 */
export declare function readWorkspace(cwd: string, signal?: AbortSignal): Promise<WorkspaceInfo>;
/** Options for an authenticated push. */
export interface PushOptions {
    cwd: string;
    /** Remote name; defaults to `origin`. */
    remote?: string;
    /** Branch to push; defaults to the current branch. */
    branch?: string;
    token: string;
    force?: boolean;
    setUpstream?: boolean;
    signal?: AbortSignal;
    timeoutMs?: number;
}
/** The outcome of an authenticated push. */
export interface PushResult {
    ok: boolean;
    code: number;
    stdout: string;
    stderr: string;
    remote: string;
    branch: string;
}
/**
 * Push a branch with the resolved token.
 *
 * `--force-with-lease` is used instead of `--force` so a force push never
 * discards commits the caller has not seen.
 * @param options - checkout, remote, branch, and credential.
 * @returns the git outcome, with the token redacted.
 */
export declare function pushBranch(options: PushOptions): Promise<PushResult>;
