import type { ToolExecutionLike } from '../types.js';
import { type ToolRuntime } from './shared.js';
type Args = Record<string, unknown>;
export declare class InvalidWrite extends Error {
}
export declare function prepareWrite(runtime: ToolRuntime, exec: ToolExecutionLike, name: string, args: Args, login: string): Promise<Args>;
export {};
