/** Lazy per-plugin handles. Serialize read/modify/write across windows, including disposal. */
export declare function baselines(provider: () => unknown): {
    access(host: string, login: string, repo: string, number: number, sha: string | undefined, signal: AbortSignal): Promise<{
        local: boolean;
        sha: string | null;
    }>;
    favorites(host: string, login: string, repo: string | undefined, pin: boolean | undefined, signal: AbortSignal): Promise<string[] | null>;
    close(): Promise<void>;
};
