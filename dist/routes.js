/**
 * The browser half's HTTP surface.
 *
 * The login panel and settings card talk to these routes over same-origin
 * `fetch`. The token never crosses this boundary: responses carry status,
 * login, scopes, and the device-flow code only.
 * @module dsh-github/routes
 */
import { randomUUID } from 'node:crypto';
import { ghAuthStatus, recordFromToken, startDeviceFlow, validateToken } from './auth.js';
import { runGh } from './gh.js';
/** Route prefix owned by this plugin. */
export const ROUTE_PREFIX = '/dsh-github';
/** Write a JSON response. */
function json(res, status, body) {
    const payload = Buffer.from(JSON.stringify(body), 'utf8');
    res.writeHead(status, {
        'content-type': 'application/json; charset=utf-8',
        'content-length': String(payload.length),
        'cache-control': 'no-store',
    });
    res.end(payload);
}
/** Read a bounded JSON request body. */
async function readJson(req) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        size += buffer.length;
        if (size > 64 * 1024)
            throw new Error('request body is too large');
        chunks.push(buffer);
    }
    if (size === 0)
        return {};
    const text = Buffer.concat(chunks).toString('utf8');
    const parsed = JSON.parse(text);
    return typeof parsed === 'object' && parsed !== null ? parsed : {};
}
/** Reject cross-site mutations. */
function sameOrigin(req) {
    const origin = req.headers.origin;
    if (typeof origin !== 'string' || origin === '')
        return true;
    const host = req.headers.host;
    if (typeof host !== 'string' || host === '')
        return false;
    try {
        return new URL(origin).host === host;
    }
    catch {
        return false;
    }
}
/**
 * Register the plugin's HTTP routes.
 * @param ctx - plugin context exposing `webServer`.
 * @param deps - configuration, credential store, and the gh probe.
 * @returns the effect disposer.
 */
export function registerRoutes(ctx, deps) {
    const pending = new Map();
    const status = async () => {
        const record = await deps.store.load();
        const probe = await deps.ghProbe();
        return {
            connected: record !== null,
            login: record?.login ?? '',
            host: record?.host ?? deps.config.host,
            scopes: record?.scopes ?? [],
            tokenType: record?.tokenType ?? '',
            gh: probe,
            oauth: {
                clientIdConfigured: deps.config.oauthClientId !== '',
                scopes: deps.config.oauthScopes,
            },
            readOnly: deps.config.readOnly,
        };
    };
    const handler = (req, res) => {
        void (async () => {
            const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
            const path = url.pathname.startsWith(ROUTE_PREFIX) ? url.pathname.slice(ROUTE_PREFIX.length) || '/' : url.pathname;
            const method = (req.method ?? 'GET').toUpperCase();
            if (method === 'GET' && (path === '/status' || path === '/')) {
                json(res, 200, await status());
                return;
            }
            if (method !== 'POST') {
                json(res, 405, { error: 'method not allowed' });
                return;
            }
            if (!sameOrigin(req)) {
                json(res, 403, { error: 'cross-origin request refused' });
                return;
            }
            if (path === '/login/pat') {
                const body = await readJson(req);
                const token = typeof body.token === 'string' ? body.token.trim() : '';
                if (token === '') {
                    json(res, 400, { error: 'a token is required' });
                    return;
                }
                const check = await validateToken(token, deps.config.host);
                if (!check.ok) {
                    json(res, 400, { error: check.message ?? 'the token was rejected by GitHub' });
                    return;
                }
                await deps.store.save(recordFromToken(token, deps.config.host, 'pat', check));
                json(res, 200, { ok: true, login: check.login ?? '', scopes: check.scopes ?? [] });
                return;
            }
            if (path === '/login/gh') {
                const probe = await deps.ghProbe();
                if (!probe.installed) {
                    json(res, 400, { error: 'the GitHub CLI (gh) is not installed' });
                    return;
                }
                const result = await runGh(['auth', 'token', '--hostname', deps.config.host], { host: deps.config.host, timeoutMs: 15_000 });
                const token = result.stdout.trim();
                if (result.code !== 0 || token === '') {
                    json(res, 400, { error: 'the GitHub CLI is not signed in for this host' });
                    return;
                }
                const check = await validateToken(token, deps.config.host);
                if (!check.ok) {
                    json(res, 400, { error: check.message ?? 'the GitHub CLI token was rejected' });
                    return;
                }
                await deps.store.save(recordFromToken(token, deps.config.host, 'gh', check));
                json(res, 200, { ok: true, login: check.login ?? '', scopes: check.scopes ?? [] });
                return;
            }
            if (path === '/login/device/start') {
                try {
                    const session = await startDeviceFlow({ clientId: deps.config.oauthClientId, host: deps.config.host, scopes: deps.config.oauthScopes });
                    const id = randomUUID();
                    pending.set(id, { session, expiresAt: Date.now() + session.start.expiresIn * 1000 });
                    for (const [key, value] of pending) {
                        if (value.expiresAt < Date.now())
                            pending.delete(key);
                    }
                    json(res, 200, { ok: true, sessionId: id, ...session.start });
                }
                catch (error) {
                    json(res, 400, { error: error.message });
                }
                return;
            }
            if (path === '/login/device/poll') {
                const body = await readJson(req);
                const id = typeof body.sessionId === 'string' ? body.sessionId : '';
                const entry = pending.get(id);
                if (entry === undefined) {
                    json(res, 404, { error: 'unknown or expired login session' });
                    return;
                }
                if (entry.expiresAt < Date.now()) {
                    pending.delete(id);
                    json(res, 200, { status: 'expired' });
                    return;
                }
                const poll = await entry.session.poll();
                if (poll.status === 'success') {
                    pending.delete(id);
                    const check = await validateToken(poll.token, deps.config.host);
                    if (!check.ok) {
                        json(res, 200, { status: 'error', message: check.message ?? 'the token was rejected' });
                        return;
                    }
                    await deps.store.save(recordFromToken(poll.token, deps.config.host, 'oauth', check));
                    json(res, 200, { status: 'success', login: check.login ?? '' });
                    return;
                }
                json(res, 200, { status: poll.status, ...poll.status === 'error' ? { message: poll.message } : {} });
                return;
            }
            if (path === '/logout') {
                await deps.store.clear();
                json(res, 200, { ok: true });
                return;
            }
            json(res, 404, { error: 'not found' });
        })().catch((error) => {
            if (!res.headersSent)
                json(res, 500, { error: error.message });
            else
                res.end();
        });
    };
    return ctx.webServer.register({ kind: 'prefix', path: ROUTE_PREFIX, handler });
}
/**
 * Probe the GitHub CLI once and cache the answer briefly.
 * @param host - the configured host.
 * @returns install/authentication facts for the login panel.
 */
export function createGhProbe(host) {
    let cached = null;
    return async () => {
        if (cached !== null && Date.now() - cached.at < 30_000)
            return cached.value;
        let installed = false;
        try {
            const version = await runGh(['--version'], { host, timeoutMs: 5_000 });
            installed = version.code === 0;
        }
        catch {
            installed = false;
        }
        let authenticated = false;
        let login = '';
        if (installed) {
            const status = await ghAuthStatus(host);
            const entry = status?.hosts?.[host]?.[0];
            authenticated = entry?.state === 'success';
            login = typeof entry?.login === 'string' ? entry.login : '';
        }
        const value = { installed, authenticated, login };
        cached = { at: Date.now(), value };
        return value;
    };
}
//# sourceMappingURL=routes.js.map