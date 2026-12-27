/** GitHub code browser. Pin all file and image reads to immutable objects. */
import type { ReadRequest, ReadResults } from './contracts.js';
import { type GhOptions, type ghGraphql } from './gh.js';
type SourceOp = 'source' | 'tree' | 'blob' | 'readme';
export declare function imagePath(path: unknown): path is string;
export declare function readImage(request: Extract<ReadRequest, {
    op: 'image';
}>, opts: GhOptions, cli: {
    graphql: typeof ghGraphql;
    api(path: string, options: GhOptions): Promise<unknown>;
}): Promise<ReadResults['image']>;
export declare function readSource(request: Extract<ReadRequest, {
    op: SourceOp;
}>, get: (path: string) => Promise<unknown>, limit?: number): Promise<ReadResults[SourceOp]>;
export {};
