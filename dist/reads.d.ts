import type { ReadRequest, ReadResults } from './contracts.js';
import { ghGraphql, type GhOptions, type GhResult } from './gh.js';
type Reader = {
    graphql: typeof ghGraphql;
    api(path: string, options: GhOptions): Promise<unknown>;
    run(args: string[], options: GhOptions): Promise<GhResult>;
};
/** All read operations use a single bounded page. Tests substitute a recording transport. */
export declare function readGitHub(request: ReadRequest, opts: GhOptions & {
    login?: string;
    maxReadChars?: number;
}, cli?: Reader): Promise<ReadResults[keyof ReadResults]>;
export {};
