import type { Mutation, Preview, Written, WriteAction } from './contracts.js';
import type { ResolvedConfig } from './config.js';
import { type GhOptions } from './gh.js';
import type { AuthStore } from './auth.js';
/** Validate the complete shape. An unknown field must never silently reach the REST body. */
export declare function validateMutation(m: Mutation): WriteAction;
export declare class WritePreviews {
    #private;
    private config;
    private store;
    constructor(config: ResolvedConfig, store: AuthStore);
    prepare(login: string, mutation: Mutation, options: GhOptions): Promise<Preview>;
    confirm(login: string, ticket: string, options: GhOptions): Promise<Written>;
    dismiss(ticket: string): void;
    dispose(): void;
}
