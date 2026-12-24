/**
 * The only process boundary for GitHub requests. The GitHub CLI owns the
 * credentials and transports structured request bodies on standard input.
 */
import { StringDecoder } from 'node:string_decoder';
import { stripVTControlCharacters } from 'node:util';
import { spawn } from 'node:child_process';
import { dirname } from 'node:path';
import { githubHost } from './config.js';
export class GhError extends Error {
    code;
    exitCode;
    stderr;
    constructor(code, message, exitCode = null, stderr = '') {
        super(redact(message));
        this.code = code;
        this.exitCode = exitCode;
        this.stderr = stderr;
        this.name = 'GhError';
        this.stderr = redact(stderr);
    }
}
/** Include enterprise managed users, and app identities in account output. */
export function isLogin(login) {
    return typeof login === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}(?:\[bot\])?$/u.test(login);
}
export function isRepository(repo) {
    if (typeof repo !== 'string')
        return false;
    const parts = repo.split('/');
    const owner = parts[0] ?? '';
    const name = parts[1] ?? '';
    return parts.length === 2 && isLogin(owner) && !owner.includes('[')
        && /^[A-Za-z0-9_.-]{1,100}$/u.test(name) && name !== '.' && name !== '..';
}
export function webBase(host) {
    return `https://${githubHost(host)}`;
}
export function apiBase(host) {
    const name = githubHost(host);
    return name === 'github.com' || name.endsWith('.ghe.com') ? `https://api.${name}` : `https://${name}/api/v3`;
}
const SECRET_FIELD = /^(?:(?:access|oauth|temp_clone|installation|auth|refresh|session|id|github|gh)_?token|token|authorization|password|secret|client_?secret|private_?key|credentials?)$/iu;
const TOKEN = /(?:gh[pousr]_|github_pat_)[0-9A-Za-z_-]{8,}/gu;
const SIGNATURE = /([?&](?:token|access_token|auth|signature|sig|jwt|x-amz-(?:signature|security-token|credential))=)[^&"'\s\\<>]+/giu;
/** Remove known credentials, login-bearing URLs, bearer headers and signed links. */
export function redact(text, secrets = []) {
    let out = text;
    for (const secret of secrets) {
        if (secret !== undefined && secret.length >= 8)
            out = out.replaceAll(secret, '[REDACTED]');
    }
    return out
        .replace(TOKEN, '[REDACTED]')
        .replace(/(https?:\/\/)[^/\s"@<>]+@/giu, '$1[REDACTED]@')
        .replace(/\b(Bearer|authorization:\s*Basic)\s+[\w.+/=-]{8,}/giu, '$1 [REDACTED]')
        .replace(SIGNATURE, '$1[REDACTED]');
}
// Keep a bounded suffix of sanitized lines. Decode across chunk boundaries and
// track PEM state even after the opening marker has fallen out of the window.
function logTail(limit, secrets) {
    const decoder = new StringDecoder('utf8');
    let pending = '', tail = '';
    let privateKey = false, overflow = false, truncated = false;
    function line(raw) {
        if (overflow || raw.length > 65536) {
            overflow = false;
            truncated = true;
            return '[…]';
        }
        const clean = stripVTControlCharacters(raw).replaceAll('\t', ' ').replace(/[\p{Cc}\p{Cf}]/gu, '');
        if (/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/u.test(clean))
            privateKey = true;
        if (privateKey) {
            if (/-----END [A-Z0-9 ]*PRIVATE KEY-----/u.test(clean))
                privateKey = false;
            return '[REDACTED]';
        }
        return redact(clean, secrets)
            .replace(/\b(?:(?:AKIA|ASIA)[0-9A-Z]{16}|AIza[\w-]{35}|sk-[\w-]{16,}|xox[baprs]-[\w-]{10,})\b/gu, '[REDACTED]')
            .replace(/(\b[\w.-]{0,80}(?:password|passwd|token|secret|api[_-]?key|access[_-]?key(?:[_-]?id)?|accountkey|authorization|credential|private[_-]?key)["']?\s*[:=]\s*).*/giu, '$1[REDACTED]');
    }
    function append(value) {
        tail += value;
        if (tail.length > limit) {
            truncated = true;
            tail = tail.slice(-limit);
        }
    }
    return {
        push(chunk) {
            const lines = (pending + decoder.write(chunk)).split('\n');
            pending = lines.pop();
            if (lines.length)
                append(lines.map(line).join('\n') + '\n');
            if (pending.length > 65536) {
                overflow = true;
                pending = '';
            }
        },
        finish() {
            append(line(pending + decoder.end()));
            return { stdout: tail.replace(/^[\uDC00-\uDFFF]/u, ''), truncated };
        },
    };
}
function failureDetail(code) {
    switch (code) {
        case 'not-connected': return 'GitHub rejected the current login. Check gh auth status.';
        case 'forbidden': return 'GitHub denied access. Check the account permissions and repository policy.';
        case 'not-found': return 'GitHub could not find the resource or the active account cannot access it.';
        case 'rate-limit': return 'GitHub rate limit reached. Wait for the limit to reset.';
        case 'conflict': return 'GitHub could not apply this change. Refresh the item and check its latest state.';
        case 'validation': return 'GitHub rejected the submitted fields. Check their values and try again.';
        case 'timeout': return 'The GitHub request timed out.';
        case 'network': return 'Could not reach GitHub. Check the network and proxy settings.';
        case 'graphql-failed': return 'GitHub rejected the GraphQL operation.';
        default: return 'The GitHub CLI request failed.';
    }
}
/** Classify stderr without forwarding server bodies, user paths or proxy diagnostics. */
export function ghFailure(result, fallback = 'gh-failed') {
    const detail = result.stderr || result.stdout.slice(0, 2048);
    const status = /\bHTTP(?:\/[\d.]+)?\s+([45]\d\d)\b/iu.exec(detail)?.[1];
    let code = fallback;
    if (status === '429' || /(?:rate limit|rate_limit)/iu.test(detail))
        code = 'rate-limit';
    else if (status === '401' || result.code === 4 || /bad credentials|not logged in(?:to)?|gh auth login/iu.test(detail))
        code = 'not-connected';
    else if (status === '403' || /resource not accessible|forbidden/iu.test(detail))
        code = 'forbidden';
    else if (status === '404')
        code = 'not-found';
    else if (status === '405' || status === '409' || status === '412')
        code = 'conflict';
    else if (status === '400' || status === '422')
        code = 'validation';
    else if (status === '408' || status === '504' || /timed? out|timeout|deadline exceeded/iu.test(detail))
        code = 'timeout';
    else if (status?.startsWith('5') || /network|no such host|connection|connecting|dial tcp|tls handshake|certificate|could not resolve|proxyconnect|dns lookup/iu.test(detail))
        code = 'network';
    const hint = status ? `(HTTP ${status})` : '';
    return new GhError(code, failureDetail(code), result.code, hint);
}
// Allow the CLI to find its normal config, keychain and proxies without
// inheriting unrelated host secrets, GH_REPO, GH_DEBUG or interactive helpers.
const CLI_ENV = new Set([
    'PATH', 'PATHEXT', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'SYSTEMDRIVE', 'TEMP', 'TMP', 'TMPDIR',
    'HOME', 'USER', 'USERNAME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'HOMEDRIVE', 'HOMEPATH',
    'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_RUNTIME_DIR', 'XDG_CACHE_HOME', 'DBUS_SESSION_BUS_ADDRESS',
    'LANG', 'LC_ALL', 'LC_CTYPE', 'TZ', 'GH_CONFIG_DIR',
    'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY', 'SSL_CERT_DIR', 'SSL_CERT_FILE',
]);
/** For local git inspection, set includeCredential=false even if gh is signed in. */
export function childEnv(host, includeCredential = true) {
    host = githubHost(host);
    const cloud = host === 'github.com' || host.endsWith('.ghe.com') || host === 'github.localhost';
    const auth = cloud ? ['GH_TOKEN', 'GITHUB_TOKEN'] : ['GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN'];
    const env = Object.create(null);
    for (const key of Object.keys(process.env)) {
        const name = key.toUpperCase();
        if (CLI_ENV.has(name))
            env[key] = process.env[key];
        if (includeCredential && auth.includes(process.platform === 'win32' ? name : key))
            env[name] = process.env[key];
    }
    return {
        ...env,
        GH_HOST: host,
        GH_PROMPT_DISABLED: '1',
        GH_NO_UPDATE_NOTIFIER: '1',
        GH_NO_EXTENSION_UPDATE_NOTIFIER: '1',
        GH_TELEMETRY: 'false',
        GH_SPINNER_DISABLED: '1',
        GIT_TERMINAL_PROMPT: '0',
        NO_COLOR: '1',
        CLICOLOR: '0',
    };
}
/**
 * Nonzero exits can carry useful JSON (e.g. gh pr checks). Keep such results
 * intact for callers. Fail early for cancellation, timeout or output overflow.
 */
export async function runGh(args, opts = {}) {
    if (args[0] === 'auth' && (args[1] !== 'status' || args.slice(2).some(arg => arg.startsWith('-') && !['--hostname', '--json', '--no-refresh', '--active'].includes(arg)))) {
        throw new GhError('validation', 'Only public gh account status can be queried.');
    }
    if (opts.signal?.aborted)
        throw new GhError('cancelled', 'GitHub request cancelled.');
    const env = childEnv(opts.host ?? 'github.com');
    const secrets = [env.GH_TOKEN, env.GITHUB_TOKEN, env.GH_ENTERPRISE_TOKEN, env.GITHUB_ENTERPRISE_TOKEN];
    // KnownHosts treats GH_HOST itself as a configured login. With an empty
    // profile, --hostname alone lets gh report "signed out" without a request.
    // Keep GH_HOST for environment credentials, especially enterprise tokens.
    if (args[0] === 'auth' && !secrets.some(Boolean))
        delete env.GH_HOST;
    const max = opts.maxBytes ?? 8 * 1024 * 1024;
    return new Promise((resolve, reject) => {
        let child;
        try {
            child = spawn('gh', args, {
                // Windows otherwise searches the untrusted current workspace for gh.exe.
                cwd: dirname(process.execPath),
                env,
                shell: false,
                windowsHide: true,
                stdio: ['pipe', 'pipe', 'pipe'],
            });
        }
        catch {
            reject(new GhError('gh-spawn', 'Could not start the GitHub CLI.'));
            return;
        }
        let settled = false;
        let inputError = false;
        const log = opts.logTailChars ? logTail(opts.logTailChars, secrets) : undefined;
        const output = [];
        let bytes = 0;
        let stderr = '';
        const abort = () => fail(new GhError('cancelled', 'GitHub request cancelled.'));
        const timer = setTimeout(() => fail(new GhError('timeout', failureDetail('timeout'))), opts.timeoutMs ?? 60_000);
        function cleanup() {
            settled = true;
            clearTimeout(timer);
            opts.signal?.removeEventListener('abort', abort);
        }
        function fail(error) {
            if (settled)
                return;
            cleanup();
            if (child.exitCode === null)
                child.kill('SIGKILL');
            reject(error);
        }
        opts.signal?.addEventListener('abort', abort, { once: true });
        child.on('error', (error) => {
            if (error.code === 'ENOENT')
                fail(new GhError('gh-missing', 'Install the GitHub CLI (gh) and restart DSH.'));
            else
                fail(new GhError('gh-spawn', 'Could not start the GitHub CLI.'));
        });
        child.stdout.on('data', (chunk) => {
            if (settled)
                return;
            if (log)
                return log.push(chunk);
            bytes += chunk.length;
            if (bytes > max) {
                fail(new GhError('output-limit', 'GitHub returned too much data. Request a smaller page or a narrower query.'));
            }
            else {
                output.push(chunk);
            }
        });
        child.stderr.setEncoding('utf8');
        child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-64_000); });
        // gh may exit before it consumes stdin. Do not turn EPIPE into a process crash.
        child.stdin.on('error', () => { inputError = true; });
        child.stdout.on('error', () => fail(new GhError('gh-spawn', 'Could not read the GitHub CLI response.')));
        child.stderr.on('error', () => fail(new GhError('gh-spawn', 'Could not read GitHub CLI diagnostics.')));
        child.once('close', code => {
            if (settled)
                return;
            if (inputError && code === 0) {
                fail(new GhError('gh-spawn', 'The GitHub CLI closed its input before the request was sent.'));
                return;
            }
            cleanup();
            resolve({
                code: code ?? -1,
                ...(log ? log.finish() : { stdout: redact(Buffer.concat(output, bytes).toString('utf8'), secrets) }),
                stderr: redact(stderr, secrets),
            });
        });
        child.stdin.end(opts.input);
    });
}
function parseJson(result, fallback) {
    if (result.code !== 0)
        throw ghFailure(result, fallback);
    if (!result.stdout.trim())
        return undefined; // HTTP 204, e.g. a deleted branch
    try {
        // Some repo and installation endpoints return short-lived access tokens.
        // Also redact after decoding JSON escapes, including in nested responses.
        return JSON.parse(result.stdout, (key, value) => {
            if (SECRET_FIELD.test(key) || key === '__proto__')
                return undefined;
            return typeof value === 'string' ? redact(value) : value;
        });
    }
    catch {
        throw new GhError('gh-bad-json', 'The GitHub CLI returned an unreadable response.', result.code);
    }
}
export async function ghJson(args, opts = {}) {
    return parseJson(await runGh(args, opts), 'gh-failed');
}
/** Reject full URLs, CLI flags, gh placeholders and path traversal. */
function validateEndpoint(endpoint) {
    const invalid = new GhError('invalid-path', 'Use a relative GitHub API path without flags or traversal.');
    if (!/^[A-Za-z0-9_-]+(?:[/?]|$)/u.test(endpoint) || endpoint.startsWith('-')
        || /[\u0000-\u0020\u007f#{}\\]/u.test(endpoint))
        throw invalid;
    let path;
    try {
        path = decodeURIComponent(endpoint.split('?')[0]);
    }
    catch {
        throw invalid;
    }
    if (/(?:^|\/)\.{1,2}(?:\/|$)|[\u0000-\u001f\u007f\\]|%(?:2e|2f|5c|25)/iu.test(path))
        throw invalid;
}
export async function ghApi(path, opts = {}) {
    validateEndpoint(path);
    const method = opts.method ?? 'GET';
    if (!['GET', 'POST', 'PATCH', 'PUT', 'DELETE'].includes(method)
        || (method === 'GET' && opts.body !== undefined)
        || (method !== 'GET' && opts.paginate)) {
        throw new GhError('validation', 'Invalid GitHub API method, request body or pagination mode.');
    }
    const args = ['api', path, '--hostname', githubHost(opts.host), '--method', method];
    if (opts.body !== undefined)
        args.push('--input', '-');
    if (opts.paginate)
        args.push('--paginate', '--slurp');
    else if (opts.jq !== undefined)
        args.push('--jq', opts.jq);
    const result = await runGh(args, { ...opts, input: JSON.stringify(opts.body) });
    const data = parseJson(result, path === 'graphql' ? 'graphql-failed' : 'api-failed');
    return opts.paginate && Array.isArray(data) ? data.flat() : data;
}
export async function ghGraphql(query, variables = {}, opts = {}) {
    // A JSON body preserves Int, Boolean, arrays and null. -f stringifies them.
    const response = await ghApi('graphql', {
        ...opts, method: 'POST', body: { query, variables },
    });
    if (response?.data == null || response.errors?.length) {
        throw new GhError('graphql-failed', failureDetail('graphql-failed'));
    }
    return response.data;
}
export async function readRateLimit(opts = {}) {
    try {
        const data = await ghApi('rate_limit', opts);
        return {
            remaining: typeof data?.rate?.remaining === 'number' ? data.rate.remaining : null,
            resetAt: typeof data?.rate?.reset === 'number' ? data.rate.reset : null,
        };
    }
    catch (error) {
        if (opts.signal?.aborted)
            throw error;
        return { remaining: null, resetAt: null };
    }
}
//# sourceMappingURL=gh.js.map