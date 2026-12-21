/**
 * Shared wire and plugin types.
 *
 * The plugin deliberately has **no runtime dependency** on `@deepseek-ai/*`
 * packages: a profile install does not hand the official packages to a
 * third-party plugin, so a runtime import of one can fail to resolve. Tool
 * definitions therefore use the documented raw JSON-Schema form of the tool
 * registry instead of `defineTool`, and every structure below mirrors that
 * contract structurally.
 * @module dsh-better-github/types
 */
export {};
//# sourceMappingURL=types.js.map