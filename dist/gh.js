/**
 * The `gh` execution layer.
 *
 * Every GitHub operation runs through the GitHub CLI so the plugin inherits
 * its authentication, pagination, enterprise-host handling, and stable JSON
 * projections. The token is passed through `GH_TOKEN` (never argv), the child
 * environment is scrubbed of ambient GitHub tokens, and captured output is
 * redacted before it can reach a tool result or the log.
 * @module dsh-github/gh
 */
import { spawn } from 'node:child_process';
/** Ambient variables that would silently override or leak a credential. */
const SCRUBBED_ENV = [
    'GH_TOKEN',
    'GITHUB_TOKEN',
    'GH_ENTERPRISE_TOKEN',
    'GITHUB_ENTERPRISE_TOKEN',
    'GH_DEBUG',
    'GIT_ASKPASS',
];
/** Matches GitHub token shapes so they can be redacted from captured text. */
const TOKEN_PATTERN = /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|ghs_[A-Za-z0-9]{20,})\b/gu;
/** A failed or unusable `gh` invocation. */
export class GhError extends Error {
    code;
    exitCode;
    stderr;
    constructor(code, message, exitCode = null, stderr = '') {
        super(message);
        this.name = 'GhError';
        this.code = code;
        this.exitCode = exitCode;
        this.stderr = stderr;
    }
}
/** The web origin for a host (`https://github.com`). */
export function webBase(host) {
    return host === 'github.com' ? 'https://github.com' : `https://${host}`;
}
/** The REST API origin for a host. */
export function apiBase(host) {
    return host === 'github.com' ? 'https://api.github.com' : `https://${host}/api/v3`;
}
/**
 * Replace known secrets and any token-shaped text with a marker.
 * @param text - captured output or an error message.
 * @param secrets - additional exact secrets to remove.
 * @returns redacted text.
 */
export function redact(text, secrets = []) {
    let out = text;
    for (const secret of secrets) {
        if (typeof secret === 'string' && secret.length >= 8)
            out = out.split(secret).join('***');
    }
    return out.replace(TOKEN_PATTERN, '***');
}
/** Build the child environment for one invocation. */
function childEnv(opts) {
    const env = { ...process.env };
    for (const key of SCRUBBED_ENV)
        delete env[key];
    if (opts.token !== undefined && opts.token !== '')
        env.GH_TOKEN = opts.token;
    if (opts.host !== undefined && opts.host !== '' && opts.host !== 'github.com')
        env.GH_HOST = opts.host;
    env.GH_PROMPT_DISABLED = '1';
    env.GH_PAGER = 'cat';
    env.GH_NO_UPDATE_NOTIFIER = '1';
    env.NO_COLOR = '1';
    env.CLICOLOR = '0';
    env.GIT_TERMINAL_PROMPT = '0';
    return env;
}
/**
 * Run `gh` and capture its output.
 *
 * A missing binary becomes a `gh-missing` error; a non-zero exit is returned
 * to the caller (some commands, such as `gh pr checks`, exit non-zero while
 * still reporting useful data).
 * @param args - arguments after the binary name.
 * @param opts - token, host, cancellation, timeout, and stdin.
 * @returns captured stdout/stderr and the exit code.
 */
export function runGh(args, opts = {}) {
    const timeoutMs = opts.timeoutMs ?? 60_000;
    const maxBytes = opts.maxBytes ?? 8 * 1024 * 1024;
    const signals = [];
    if (opts.signal !== undefined)
        signals.push(opts.signal);
    signals.push(AbortSignal.timeout(timeoutMs));
    const signal = signals.length === 1 ? signals[0] : AbortSignal.any(signals);
    return new Promise((resolve, reject) => {
        let child;
        try {
            child = spawn('gh', args, {
                env: childEnv(opts),
                signal,
                stdio: ['pipe', 'pipe', 'pipe'],
                windowsHide: true,
            });
        }
        catch (error) {
            reject(new GhError('gh-missing', `the GitHub CLI (\`gh\`) could not be started: ${error.message}`));
            return;
        }
        let stdout = '';
        let stderr = '';
        let truncated = false;
        child.stdout?.setEncoding('utf8');
        child.stderr?.setEncoding('utf8');
        child.stdout?.on('data', (chunk) => {
            if (stdout.length >= maxBytes) {
                truncated = true;
                return;
            }
            stdout += chunk.slice(0, maxBytes - stdout.length);
        });
        child.stderr?.on('data', (chunk) => {
            stderr = (stderr + chunk).slice(-64_000);
        });
        child.on('error', (error) => {
            if (error.code === 'ENOENT') {
                reject(new GhError('gh-missing', 'the GitHub CLI (`gh`) is not installed or not on PATH', null, ''));
                return;
            }
            reject(new GhError('gh-spawn', `gh could not run: ${error.message}`));
        });
        child.on('close', (code) => {
            resolve({
                stdout: truncated ? `${stdout}\n… (truncated)` : stdout,
                stderr: redact(stderr, [opts.token]),
                code: code ?? -1,
            });
        });
        if (opts.input !== undefined) {
            child.stdin?.end(opts.input);
        }
        else {
            child.stdin?.end();
        }
    });
}
/**
 * Run `gh` and parse its stdout as JSON.
 * @param args - arguments after the binary name.
 * @param opts - invocation options.
 * @returns the parsed JSON value.
 */
export async function ghJson(args, opts = {}) {
    const result = await runGh(args, opts);
    const stdout = redact(result.stdout, [opts.token]).trim();
    if (result.code !== 0) {
        const detail = result.stderr.trim() || stdout || `gh exited with code ${result.code}`;
        throw new GhError('gh-failed', detail, result.code, result.stderr);
    }
    if (stdout === '')
        return undefined;
    try {
        return JSON.parse(stdout);
    }
    catch {
        throw new GhError('gh-bad-json', `gh returned output that is not JSON: ${stdout.slice(0, 300)}`, result.code, result.stderr);
    }
}
/**
 * Call a GitHub REST endpoint through `gh api`.
 * @param path - endpoint path relative to the API root (`repos/o/r`).
 * @param opts - method, body, pagination, and invocation options.
 * @returns the parsed response body.
 */
export async function ghApi(path, opts = {}) {
    const args = ['api', path, '--method', opts.method ?? 'GET'];
    let input;
    if (opts.body !== undefined) {
        args.push('--input', '-');
        input = JSON.stringify(opts.body);
    }
    if (opts.paginate === true) {
        args.push('--paginate', '--slurp');
    }
    else if (opts.jq !== undefined) {
        args.push('--jq', opts.jq);
    }
    const result = await runGh(args, { ...opts, input });
    const stdout = redact(result.stdout, [opts.token]).trim();
    if (result.code !== 0) {
        throw new GhError('api-failed', result.stderr.trim() || stdout || `gh api exited with code ${result.code}`, result.code, result.stderr);
    }
    if (stdout === '')
        return undefined;
    let parsed;
    try {
        parsed = JSON.parse(stdout);
    }
    catch {
        throw new GhError('api-bad-json', `gh api returned output that is not JSON: ${stdout.slice(0, 300)}`, result.code, result.stderr);
    }
    if (opts.paginate === true && Array.isArray(parsed)) {
        return parsed.flat();
    }
    return parsed;
}
/**
 * Call the GitHub GraphQL API through `gh api graphql`.
 * @param query - the GraphQL document.
 * @param variables - GraphQL variables.
 * @param opts - invocation options.
 * @returns the `data` member of the response.
 */
export async function ghGraphql(query, variables = {}, opts = {}) {
    const args = ['api', 'graphql', '-f', `query=${query}`];
    for (const [key, value] of Object.entries(variables)) {
        if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
            args.push('-f', `${key}=${String(value)}`);
        }
        else {
            args.push('-f', `${key}=${JSON.stringify(value)}`);
        }
    }
    const result = await ghJson(args, opts);
    if (Array.isArray(result.errors) && result.errors.length > 0) {
        throw new GhError('graphql-failed', result.errors.map((error) => error.message ?? 'GraphQL error').join('; '));
    }
    return result.data;
}
/**
 * Read the REST rate limit through `gh api`.
 * @param opts - invocation options.
 * @returns remaining requests and the reset epoch, or nulls when unavailable.
 */
export async function readRateLimit(opts = {}) {
    try {
        const data = await ghApi('rate_limit', opts);
        return {
            remaining: typeof data?.rate?.remaining === 'number' ? data.rate.remaining : null,
            resetAt: typeof data?.rate?.reset === 'number' ? data.rate.reset : null,
        };
    }
    catch {
        return { remaining: null, resetAt: null };
    }
}
//# sourceMappingURL=gh.js.map