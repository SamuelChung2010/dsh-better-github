/** Owner-initiated mutations. The browser can only confirm an immutable, short-lived preview. */
import { randomUUID } from 'node:crypto';
import { ghApi, GhError, isLogin, isRepository, redact } from './gh.js';
import { actionAllowed } from './approval.js';
import { isBranch } from './git.js';
import { readGitHub } from './reads.js';
import { readRepositoryTarget } from './tools/targets.js';
const LIFETIME = 2 * 60_000;
const MAX_PENDING = 16;
function check(condition, code = 'validation') {
    if (!condition)
        throw new GhError(code, 'GitHub operation could not be verified.');
}
function validText(value, limit, empty = false) {
    return typeof value === 'string' && (empty || !!value.trim()) && value.length <= limit
        && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(value)
        && value === redact(value);
}
function validTitle(value) {
    return validText(value, 256) && !/[\r\n]/u.test(value);
}
function validateFields(m) {
    const unique = (items) => new Set(items.map(s => s.toLowerCase())).size === items.length;
    if (m.labels !== undefined) {
        check(Array.isArray(m.labels) && m.labels.length <= 100
            && m.labels.every(s => validText(s, 50) && !s.includes('[REDACTED]') && !/[\r\n]/u.test(s)) && unique(m.labels));
    }
    if (m.assignees !== undefined) {
        check(Array.isArray(m.assignees) && m.assignees.length <= 10
            && m.assignees.every(s => validText(s, 100) && isLogin(s)) && unique(m.assignees));
    }
}
/** Validate the complete shape. An unknown field must never silently reach the REST body. */
export function validateMutation(m) {
    check(m && typeof m === 'object' && !Array.isArray(m) && validText(m.repo, 201) && isRepository(m.repo));
    const creation = m.type === 'newIssue' || m.type === 'newPull';
    const allowed = (keys) => {
        const fields = new Set(['type', 'repo', ...(creation ? [] : ['kind', 'number']), ...keys.split(' ')]);
        check(Object.keys(m).every(key => fields.has(key)));
    };
    if (!creation) {
        check((m.kind === 'issue' || m.kind === 'pr') && Number.isSafeInteger(m.number) && m.number >= 1);
    }
    switch (m.type) {
        case 'newIssue':
            allowed('title body labels assignees');
            check(validTitle(m.title) && validText(m.body, 65_536, true));
            validateFields(m);
            return 'issue.create';
        case 'newPull': {
            allowed('title body head base draft');
            check(validTitle(m.title) && validText(m.body, 65_536, true) && typeof m.draft === 'boolean');
            check(validText(m.head, 360) && validText(m.base, 255) && isBranch(m.base));
            const parts = m.head.split(':');
            check((parts.length === 1 || (parts.length === 2 && isLogin(parts[0])))
                && isBranch(parts.at(-1)) && m.head !== m.base);
            return 'pr.create';
        }
        case 'edit':
            allowed(m.kind === 'issue' ? 'updatedAt title body labels assignees' : 'updatedAt title body');
            check(validText(m.updatedAt, 50));
            check(m.title !== undefined || m.body !== undefined || m.labels !== undefined || m.assignees !== undefined);
            if (m.title !== undefined)
                check(validTitle(m.title));
            if (m.body !== undefined)
                check(validText(m.body, 65_536, true));
            validateFields(m);
            return m.kind === 'pr' ? 'pr.update' : 'issue.update';
        case 'state':
            allowed('updatedAt state');
            check(validText(m.updatedAt, 50) && (m.state === 'open' || m.state === 'closed'));
            return m.kind === 'pr' ? 'pr.update' : 'issue.update';
        case 'comment':
            allowed('body');
            check(validText(m.body, 65_536));
            return m.kind === 'pr' ? 'pr.comment' : 'issue.update';
        case 'review':
            allowed('body event sha base');
            check(validText(m.base, 255) && isBranch(m.base));
            check(m.kind === 'pr' && typeof m.sha === 'string' && /^[a-f0-9]{40}$/iu.test(m.sha));
            check(['APPROVE', 'REQUEST_CHANGES', 'COMMENT'].includes(m.event) && validText(m.body, 65_536, m.event === 'APPROVE'));
            return 'pr.review';
        case 'merge':
            allowed('sha method base');
            check(validText(m.base, 255) && isBranch(m.base));
            check(m.kind === 'pr' && typeof m.sha === 'string' && /^[a-f0-9]{40}$/iu.test(m.sha));
            check(['merge', 'squash', 'rebase'].includes(m.method));
            return 'pr.merge';
        default:
            throw new GhError('validation', 'Unknown GitHub operation.');
    }
}
function verifyCurrent(m, detail, login) {
    check(detail.number === m.number && (detail.pull !== undefined) === (m.kind === 'pr'), 'conflict');
    if (m.type === 'edit' || m.type === 'state') {
        check(detail.updatedAt === m.updatedAt && detail.state !== 'merged', 'conflict');
        if (m.type === 'state')
            check(detail.state !== m.state, 'conflict');
        if (m.type === 'edit' && m.body !== undefined)
            check(!detail.truncated, 'conflict');
        if (m.type === 'edit' && m.labels)
            check(!detail.labels.some(name => name.includes('[REDACTED]')), 'conflict');
        if (m.type === 'edit' && m.title !== undefined)
            check(!detail.title.includes('[REDACTED]'), 'conflict');
    }
    if (m.type === 'merge' || m.type === 'review') {
        check(detail.state === 'open' && detail.pull?.sha === m.sha && detail.pull.base === m.base, 'conflict');
        if (m.type === 'review' && m.event !== 'COMMENT')
            check(detail.author.toLowerCase() !== login.toLowerCase(), 'self-review');
        if (m.type === 'merge') {
            check(!detail.draft && detail.pull.mergeable !== false, 'conflict');
            check(!['blocked', 'dirty', 'behind', 'draft'].includes(detail.pull.mergeStatus), 'blocked');
        }
    }
}
function plan(m) {
    const repo = `repos/${m.repo}`;
    switch (m.type) {
        case 'newIssue':
            return { path: repo + '/issues', method: 'POST', body: { title: m.title, body: m.body, labels: m.labels, assignees: m.assignees } };
        case 'newPull':
            return { path: repo + '/pulls', method: 'POST', body: { title: m.title, body: m.body, head: m.head, base: m.base, draft: m.draft } };
        case 'edit':
        case 'state':
            return {
                path: `${repo}/${m.kind === 'pr' ? 'pulls' : 'issues'}/${m.number}`, method: 'PATCH',
                body: m.type === 'state' ? { state: m.state } :
                    { title: m.title, body: m.body, labels: m.labels, assignees: m.assignees },
            };
        case 'comment':
            return { path: `${repo}/issues/${m.number}/comments`, method: 'POST', body: { body: m.body } };
        case 'review':
            return {
                path: `${repo}/pulls/${m.number}/reviews`, method: 'POST',
                body: { event: m.event, commit_id: m.sha, body: m.body || undefined },
            };
        case 'merge':
            return { path: `${repo}/pulls/${m.number}/merge`, method: 'PUT', body: { sha: m.sha, merge_method: m.method } };
    }
}
function sameSet(expected, actual) {
    const lower = (str) => str.toLowerCase();
    return !!actual && actual.length === expected.length && expected.map(lower).every(name => actual.map(lower).includes(name));
}
async function send(m, options) {
    const { path, method, body } = plan(m);
    try {
        const response = await ghApi(path, { ...options, method, body });
        if (m.type === 'merge')
            check(response?.merged === true, response?.merged === false ? 'conflict' : 'unknown-result');
        else if (m.type === 'comment' || m.type === 'review')
            check(Number.isSafeInteger(response?.id) && response.id > 0, 'unknown-result');
        else
            check(response && response.number && response.number > 0 && Number.isSafeInteger(response.number)
                && (!('number' in m) || response.number === m.number), 'unknown-result');
        const ignored = [];
        if (m.type === 'newIssue' || m.type === 'edit') {
            if (m.labels && !sameSet(m.labels, response.labels?.map(label => label.name)))
                ignored.push('labels');
            if (m.assignees && !sameSet(m.assignees, response.assignees?.map(user => user.login)))
                ignored.push('assignees');
        }
        return { number: 'number' in m ? m.number : response.number, ignored };
    }
    catch (error) {
        // A lost response is not proof a comment, PR or review was not published.
        if (error instanceof GhError && ['not-connected', 'forbidden', 'not-found', 'conflict', 'validation', 'rate-limit'].includes(error.code))
            throw error;
        throw new GhError('unknown-result', 'Refresh GitHub to verify the result before retrying.');
    }
}
export class WritePreviews {
    config;
    store;
    #pending = new Map();
    constructor(config, store) {
        this.config = config;
        this.store = store;
    }
    #clearExpired() {
        for (const [id, { preview }] of this.#pending)
            if (preview.expires <= Date.now())
                this.dismiss(id);
    }
    #check(mutation) {
        const action = validateMutation(mutation);
        check(actionAllowed(this.config, action), 'read-only');
    }
    async #inspect(m, options, login) {
        if (!('number' in m))
            return;
        const { repo, kind, number } = m;
        const detail = await readGitHub({ op: 'detail', repo, kind, number }, options);
        verifyCurrent(m, detail, login);
        return detail;
    }
    async prepare(login, mutation, options) {
        const m = structuredClone(mutation);
        this.#check(m);
        const detail = await this.#inspect(m, options, login);
        options.signal?.throwIfAborted();
        this.#clearExpired();
        const preview = {
            ticket: randomUUID(), expires: Date.now() + LIFETIME, login,
            host: this.config.host, mutation: m, title: detail?.title,
            head: detail?.pull?.head, mergeStatus: detail?.pull?.mergeStatus,
        };
        if (this.#pending.size >= MAX_PENDING)
            this.dismiss(this.#pending.keys().next().value);
        const timer = setTimeout(() => this.dismiss(preview.ticket), LIFETIME).unref();
        this.#pending.set(preview.ticket, { preview, timer });
        return structuredClone(preview);
    }
    async confirm(login, ticket, options) {
        this.#clearExpired();
        const preview = this.#pending.get(ticket)?.preview;
        this.dismiss(ticket); // Consume before the first await. Only one request can win.
        check(preview && preview.login === login && preview.host === this.config.host, 'expired');
        const m = preview.mutation;
        this.#check(m);
        if ('number' in m) {
            const current = await this.#inspect(m, options, login);
            if (m.type === 'merge' || m.type === 'review')
                check(current?.pull?.head === preview.head, 'conflict');
            if (m.type === 'merge')
                check(current?.pull?.mergeStatus === preview.mergeStatus, 'conflict');
        }
        else
            await readRepositoryTarget(m.repo, options);
        const account = await this.store.status(options.signal, true);
        check(account.login === login, 'account-changed');
        check(preview.expires > Date.now(), 'expired');
        options.signal?.throwIfAborted();
        return send(m, options);
    }
    dismiss(ticket) {
        clearTimeout(this.#pending.get(ticket)?.timer);
        this.#pending.delete(ticket);
    }
    dispose() {
        for (const id of this.#pending.keys())
            this.dismiss(id);
    }
}
//# sourceMappingURL=writes.js.map