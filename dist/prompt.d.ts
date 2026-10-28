/**
 * System-prompt guidance for the GitHub tools.
 * @module dsh-github/prompt
 */
/** The section text shown to the model when the plugin is active. */
export declare const PROMPT_TEXT: string;
/** Minimal structural view of the system-prompt service. */
interface SystemPromptLike {
    section(spec: {
        name: string;
        order: number;
        text: string;
        interpolate?: boolean;
    }): void;
}
/**
 * Register the guidance section.
 * @param ctx - plugin context.
 * @returns the effect disposer, or undefined when the service is absent.
 */
export declare function registerPrompt(ctx: {
    inject: (deps: string[], fn: (ctx: {
        systemPrompt?: SystemPromptLike;
    }) => void) => () => void;
}): (() => void) | undefined;
export {};
