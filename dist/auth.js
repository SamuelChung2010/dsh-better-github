/**
 * Read the active GitHub CLI identity. This module never exports a token,
 * creates credential files or accesses records belonging to another plugin.
 */
import { GhError, ghFailure, isLogin, runGh } from './gh.js';
const STATUS_TTL_MS = 15_000;
const cancelled = () => new GhError('cancelled', 'GitHub account check cancelled.');
const malformed = () => new GhError('gh-bad-json', 'The GitHub CLI returned invalid account information.');
function isObject(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function signedOut(accounts = []) {
    return { login: null, source: null, accounts, scopes: [] };
}
/** Parse only explicitly allowed account metadata. Ignore other hosts. */
function accountStatus(data, host) {
    if (!isObject(data) || !isObject(data.hosts))
        throw malformed();
    if (!Object.hasOwn(data.hosts, host))
        return signedOut();
    const entries = data.hosts[host];
    if (!Array.isArray(entries) || !entries.every(isObject))
        throw malformed();
    const matching = entries.filter(entry => entry.host === undefined || entry.host === host);
    const accounts = [...new Set(matching
            .filter(entry => entry.state === 'success')
            .map(entry => entry.login)
            .filter((name) => typeof name === 'string' && isLogin(name)))];
    const active = matching.filter(entry => entry.active === true);
    if (active.length > 1)
        throw malformed();
    const entry = active[0];
    if (!entry || entry.state === 'refresh_expired')
        return signedOut(accounts);
    if (entry.state === 'timeout')
        throw new GhError('timeout', 'The GitHub account check timed out.');
    if (entry.state === 'error') {
        const stderr = typeof entry.error === 'string' ? entry.error : '';
        const error = ghFailure({ code: 1, stderr, stdout: '' }, 'not-connected');
        if (error.code === 'not-connected')
            return signedOut(accounts);
        throw error;
    }
    if (entry.state !== 'success' || typeof entry.login !== 'string' || !isLogin(entry.login))
        throw malformed();
    const scopes = typeof entry.scopes === 'string' ? entry.scopes.split(/[\s,]+/u) : [];
    const source = typeof entry.tokenSource === 'string' && /^(?:GH|GITHUB)(?:_ENTERPRISE)?_TOKEN$/u.test(entry.tokenSource) ? 'env' : 'gh';
    return { login: entry.login, source, accounts, scopes: scopes.filter(scope => /^[a-z0-9:_-]+$/iu.test(scope)) };
}
function parseStatus(result, host) {
    if (result.code !== 0) {
        if (/unknown flag:\s*--json\b/iu.test(result.stderr)) {
            throw new GhError('gh-outdated', 'Update GitHub CLI to 2.81.0 or newer and restart DSH.');
        }
        const error = ghFailure(result);
        if (error.code === 'not-connected')
            return signedOut();
        throw error;
    }
    let data;
    try {
        data = JSON.parse(result.stdout);
    }
    catch {
        throw malformed();
    }
    // With --json gh exits zero even if the current account is invalid.
    return accountStatus(data, host);
}
function copy(status) {
    return { ...status, accounts: [...status.accounts], scopes: [...status.scopes] };
}
export class AuthStore {
    config;
    #cache;
    #pending;
    #supportsNoRefresh = true;
    #disposed = false;
    constructor(_ctx, config) {
        this.config = config;
    }
    async resolve(signal) {
        const { login, source, scopes } = await this.status(signal);
        return login && source ? { record: { host: this.config.host, login, scopes }, source } : null;
    }
    /** Live reads share an in-flight check, confirmation always starts one after approval. */
    async status(signal, refresh = false) {
        if (this.#disposed || signal?.aborted)
            throw cancelled();
        if (refresh === true) {
            // A write confirmation must not trust a probe that started *before*
            // the user approved the change. Let its existing readers finish first.
            if (this.#pending)
                await this.#subscribe(this.#pending, signal);
            if (this.#disposed || signal?.aborted)
                throw cancelled();
            this.#cache = undefined;
        }
        if (!refresh && this.#cache && this.#cache.expires > Date.now())
            return copy(this.#cache.value);
        return this.#subscribe(this.#pending ??= this.#start(), signal);
    }
    #subscribe(current, signal) {
        current.subscribers++;
        return new Promise((resolve, reject) => {
            let done = false;
            const release = () => {
                done = true;
                signal?.removeEventListener('abort', abort);
                current.subscribers--;
            };
            const abort = () => {
                release();
                if (!current.subscribers && this.#pending === current)
                    this.invalidate();
                reject(cancelled());
            };
            signal?.addEventListener('abort', abort, { once: true });
            current.result.then(status => {
                if (done)
                    return;
                release();
                if (this.#disposed || current.controller.signal.aborted)
                    reject(cancelled());
                else
                    resolve(copy(status));
            }, error => {
                if (done)
                    return;
                release();
                reject(error);
            });
        });
    }
    async #probe(signal) {
        const { host, commandTimeoutMs } = this.config;
        const options = { host, timeoutMs: Math.min(commandTimeoutMs, 20_000), signal, maxBytes: 512 * 1024 };
        const args = ['auth', 'status', '--hostname', host, '--json', 'hosts'];
        // Avoid interrupting token rotation on cancellation. Older versions lack
        // --no-refresh. Detect that once per plugin lifetime, before network I/O.
        let result = await runGh(this.#supportsNoRefresh ? [...args, '--no-refresh'] : args, options);
        if (this.#supportsNoRefresh && result.code !== 0 && /unknown flag:\s*--no-refresh\b/iu.test(result.stderr)) {
            this.#supportsNoRefresh = false;
            result = await runGh(args, options);
        }
        return parseStatus(result, host);
    }
    #start() {
        const controller = new AbortController();
        const result = this.#probe(controller.signal).then(value => {
            if (!controller.signal.aborted)
                this.#cache = { value, expires: Date.now() + STATUS_TTL_MS };
            return value;
        }).finally(() => {
            if (this.#pending?.controller === controller)
                this.#pending = undefined;
        });
        return { controller, result, subscribers: 0 };
    }
    invalidate() {
        this.#cache = undefined;
        this.#pending?.controller.abort();
        this.#pending = undefined;
    }
    dispose() {
        this.#disposed = true;
        this.invalidate();
    }
}
//# sourceMappingURL=auth.js.map