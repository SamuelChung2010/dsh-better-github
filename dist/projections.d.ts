/** Decode GitHub responses at the boundary. Only the fields used by the panel cross it. */
import type { Change, Check, Detail, Entry, Kind, Note, Release, Repository, Target } from './contracts.js';
type Row = Record<string, unknown>;
export declare function malformed(): never;
export declare function row(value: unknown): Row;
export declare function rows(value: unknown): Row[];
export declare function text(value: unknown): string;
export declare function count(value: unknown, min?: number): number;
export declare function repository(data: Row): Repository;
export declare function label(data: Row): string;
export declare function login(data: Row): string;
/** Search and issue responses represent PRs via a nested pull_request object. */
export declare function entry(data: Row, target: {
    repo: string;
    kind: Kind;
}, host?: string, detail?: boolean): Entry;
export declare function detail(data: Row, target: Target, host?: string): Detail;
export declare function isSha(value: unknown): value is string;
export declare function commit(data: Row): {
    sha: string;
    title: string;
    author: string;
    date: string;
};
export declare function note(data: Row): Note;
export declare function change(data: Row): Change;
export declare function release(data: Row, root: string): Release;
export declare function check(data: Row): Check;
export {};
