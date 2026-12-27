import { type GhOptions } from './gh.js';
/** Preview must not create folders. An empty directory or a dangling link also counts as occupied. */
export declare function cloneDestination(root: string, repo: string): Promise<string>;
export declare function cloneRepository(destination: string, repo: string, options: GhOptions): Promise<void>;
