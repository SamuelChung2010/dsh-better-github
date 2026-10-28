/**
 * Plugin configuration.
 *
 * Hand-rolled validation keeps the package free of `@deepseek-ai/schemastery`
 * at runtime; the shape is a plain object the Cordis loader hands to `apply`.
 * @module dsh-github/config
 */
const DEFAULT_SCOPES = ['repo', 'read:org', 'workflow', 'read:user'];
function stringArray(value, fallback) {
    if (!Array.isArray(value))
        return fallback;
    const out = value.filter((item) => typeof item === 'string' && item.trim() !== '');
    return out.length > 0 ? out : fallback;
}
function positiveInt(value, fallback, max) {
    const n = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(n) || n <= 0)
        return fallback;
    return Math.min(Math.floor(n), max);
}
function hostOf(value) {
    if (typeof value !== 'string' || value.trim() === '')
        return 'github.com';
    const trimmed = value.trim().replace(/^https?:\/\//u, '').replace(/\/+$/u, '');
    return trimmed === '' ? 'github.com' : trimmed;
}
function authSourcesOf(value) {
    const allowed = ['stored', 'gh', 'env'];
    if (!Array.isArray(value))
        return allowed;
    const out = value.filter((item) => allowed.includes(item));
    return out.length > 0 ? out : allowed;
}
/**
 * Validate and default the plugin configuration.
 * @param raw - the config object from `cordis.yml`, possibly undefined.
 * @returns the resolved configuration.
 */
export function resolveConfig(raw) {
    const input = raw ?? {};
    return {
        host: hostOf(input.host),
        authSources: authSourcesOf(input.authSources),
        tokenEnv: typeof input.tokenEnv === 'string' && input.tokenEnv.trim() !== '' ? input.tokenEnv.trim() : 'GITHUB_TOKEN',
        oauthClientId: typeof input.oauthClientId === 'string' ? input.oauthClientId.trim() : '',
        oauthScopes: stringArray(input.oauthScopes, DEFAULT_SCOPES),
        workspaceDir: typeof input.workspaceDir === 'string' && input.workspaceDir.trim() !== '' ? input.workspaceDir.trim() : '',
        allowedActions: stringArray(input.allowedActions, ['*']),
        readOnly: input.readOnly === true,
        maxReadChars: positiveInt(input.maxReadChars, 40_000, 400_000),
        maxDiffChars: positiveInt(input.maxDiffChars, 60_000, 400_000),
        commandTimeoutMs: positiveInt(input.commandTimeoutMs, 60_000, 600_000),
        showLoginUi: input.showLoginUi !== false,
    };
}
//# sourceMappingURL=config.js.map