/** GitHub code browser. After resolving the branch, only immutable object IDs cross the API boundary. */
import type { ReadRequest, ReadResults } from './contracts.js';
type SourceOp = 'source' | 'tree' | 'blob' | 'readme';
export declare function readSource(request: Extract<ReadRequest, {
    op: SourceOp;
}>, get: (path: string) => Promise<unknown>, limit?: number): Promise<ReadResults[SourceOp]>;
export {};
