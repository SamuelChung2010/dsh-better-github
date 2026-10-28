import { readWorkspace } from '../git.js';
/** Canonical success schema shared by every tool (each success carries `status: 'ok'`). */
export const OK_SCHEMA = {
    type: 'object',
    additionalProperties: true,
    properties: { status: { type: 'string', const: 'ok' } },
    required: ['status'],
};
/** Canonical error schema shared by every tool. */
export const ERROR_SCHEMA = {
    type: 'object',
    additionalProperties: false,
    properties: {
        status: { type: 'string', const: 'error' },
        code: { type: 'string' },
        message: { type: 'string' },
        guidance: { type: 'string' },
    },
};
/** Canonical output declaration shared by every tool. */
export const OUTPUT = {
    schema: { oneOf: [OK_SCHEMA, ERROR_SCHEMA] },
    render: (_args, value) => renderValue(value),
};
/**
 * Build a canonical error value.
 * @param code - stable machine code.
 * @param message - what failed.
 * @param guidance - how to fix it.
 * @returns the error value.
 */
export function err(code, message, guidance) {
    return { status: 'error', code, message, ...guidance !== undefined ? { guidance } : {} };
}
/**
 * One text content block.
 * @param text - model-facing text.
 * @returns the content block list.
 */
export function text(text) {
    return [{ type: 'text', text }];
}
/** Render a canonical error, or fall back to pretty JSON. */
export function renderValue(value) {
    if (typeof value === 'object' && value !== null && value.status === 'error') {
        const error = value;
        return text(`${error.message}${error.guidance !== undefined ? `\n${error.guidance}` : ''}`);
    }
    return text(JSON.stringify(value, null, 2));
}
/**
 * Cap a string and report whether it was cut.
 * @param value - source text.
 * @param max - maximum characters.
 * @returns the possibly truncated text.
 */
export function cap(value, max) {
    return value.length > max ? `${value.slice(0, max)}\n… (truncated at ${max} characters)` : value;
}
/**
 * Read the session workspace directory when the execution exposes it.
 * @param exec - the tool execution.
 * @returns the session cwd, or null.
 */
export function sessionCwd(exec) {
    try {
        const agent = exec.agent;
        const cwd = agent?.session?.header?.cwd;
        return typeof cwd === 'string' && cwd !== '' ? cwd : null;
    }
    catch {
        return null;
    }
}
/**
 * Build a runtime bound to the plugin instance.
 * @param config - resolved plugin configuration.
 * @param store - credential store.
 * @returns the tool runtime.
 */
export function createRuntime(config, store) {
    return {
        config,
        store,
        async workspaceDir(exec) {
            return sessionCwd(exec) ?? (config.workspaceDir !== '' ? config.workspaceDir : process.cwd());
        },
        async auth(exec) {
            void exec;
            return store.resolve();
        },
    };
}
/**
 * Resolve `owner/repo` from an argument or the workspace remote.
 * @param runtime - the tool runtime.
 * @param exec - the tool execution.
 * @param explicit - the model-supplied `repo` argument.
 * @returns the repository or a structured error.
 */
export async function resolveRepo(runtime, exec, explicit) {
    if (typeof explicit === 'string' && explicit.trim() !== '') {
        const repo = explicit.trim().replace(/^\/+/u, '');
        if (!/^[\w.-]+\/[\w.-]+$/u.test(repo)) {
            return { ok: false, error: err('bad-repo', `"${explicit}" is not an owner/repo pair`, 'Pass `owner/repo`, for example `cli/cli`.') };
        }
        return { ok: true, repo, source: 'argument' };
    }
    const cwd = await runtime.workspaceDir(exec);
    const info = await readWorkspace(cwd, exec.signal).catch(() => ({ repo: null, host: null, branch: null, remoteUrl: null }));
    if (info.repo === null) {
        return {
            ok: false,
            error: err('no-repo', 'no repository was given and the workspace has no GitHub `origin` remote', 'Pass `repo` as `owner/repo`.'),
        };
    }
    return { ok: true, repo: info.repo, source: 'workspace' };
}
/**
 * Require a credential for a call.
 * @param runtime - the tool runtime.
 * @param exec - the tool execution.
 * @returns the credential or a login-guidance error.
 */
export async function requireAuth(runtime, exec) {
    const resolved = await runtime.auth(exec);
    if (resolved === null) {
        return {
            ok: false,
            error: err('not-connected', 'no GitHub account is connected', 'Sign in through the GitHub button in the composer (or the plugin settings), or run `gh auth login`.'),
        };
    }
    return { ok: true, auth: resolved.record, source: resolved.source };
}
/** Read a required string argument. */
export function requiredString(args, key) {
    const value = args[key];
    return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}
/** Read an optional string argument. */
export function optionalString(args, key) {
    const value = args[key];
    return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}
/** Read an optional positive integer argument. */
export function optionalInt(args, key, fallback, max) {
    const value = args[key];
    const n = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(n) || n <= 0)
        return fallback;
    return Math.min(Math.floor(n), max);
}
/** Read an optional boolean argument. */
export function optionalBool(args, key) {
    return args[key] === true;
}
/** Encode a repository-relative path for a REST URL. */
export function encodePath(path) {
    return path.split('/').map((segment) => encodeURIComponent(segment)).join('/');
}
//# sourceMappingURL=shared.js.map