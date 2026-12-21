/** Short, capability-specific system guidance. Never include credentials or issue content here. */
export declare function promptText(readOnly: boolean): string;
interface SystemPromptLike {
    section(spec: {
        name: string;
        order: number;
        text: string;
        interpolate?: boolean;
    }): void;
}
export declare function registerPrompt(ctx: {
    inject: (deps: string[], fn: (ctx: {
        systemPrompt?: SystemPromptLike;
    }) => void) => () => void;
}, readOnly?: boolean): () => void;
export {};
