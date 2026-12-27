/** Resolve a registered workspace's main directory across supported DSH hosts. */
/**
 * DSH 0.4 removes Workspace.path: a workspace owns an environment whose main
 * directory is its first resource. Older hosts only expose path.
 *
 * When the environment API is present, a missing workspace, missing
 * environment, or throwing mainDirectory() returns undefined instead of
 * guessing from a stale path or another configured directory.
 */
export declare function workspaceDirectory(provider: unknown, id: string): string | undefined;
