/** The browser selects an operation and typed fields, never a CLI flag, host or endpoint. */
import type { ReadRequest, ReadResults } from './contracts.js';
import { type GhOptions, type GhResult } from './gh.js';
type Reader = {
    api(path: string, options: GhOptions): Promise<unknown>;
    run(args: string[], options: GhOptions): Promise<GhResult>;
};
/** All read operations use a single bounded page. Tests substitute a recording transport. */
export declare function readGitHub(request: ReadRequest, opts: GhOptions, cli?: Reader): Promise<ReadResults[keyof ReadResults]>;
export {};
