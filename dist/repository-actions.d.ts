import type { AuthStore } from './auth.js';
import type { ResolvedConfig } from './config.js';
import type { PanelParams, RepoPreview, RepoResult, RepoStats } from './contracts.js';
import { type GhOptions } from './gh.js';
import { Tickets } from './tickets.js';
/** Batch visible repositories. Only numeric aliases are generated, names are variables. */
export declare function repositoryStats(login: string, repos: string[], options: GhOptions): Promise<RepoStats[]>;
export declare class RepositoryActions {
    #private;
    private config;
    private store;
    readonly tickets: Tickets<RepoPreview & {
        repositoryId: number;
    }>;
    constructor(config: ResolvedConfig, store: AuthStore);
    prepare(login: string, request: PanelParams['repoPreview'], options: GhOptions): Promise<RepoPreview>;
    confirm(login: string, ticket: string, options: GhOptions): Promise<RepoResult>;
}
