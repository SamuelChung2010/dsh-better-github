import { GhError, isLogin, isRepository, redact } from './gh.js';
import { matchesRepository, matchesTarget } from './tools/targets.js';
export function malformed() {
    throw new GhError('gh-bad-json', 'GitHub returned incomplete or unexpected data.');
}
export function row(value) {
    if (value === null || typeof value !== 'object' || Array.isArray(value))
        malformed();
    return value;
}
export function rows(value) {
    if (!Array.isArray(value))
        malformed();
    return value.map(row);
}
export function text(value) {
    if (typeof value !== 'string')
        malformed();
    return value;
}
export function count(value, min = 0) {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min)
        malformed();
    return value;
}
function excerpt(raw, limit) {
    const value = raw == null ? '' : text(raw);
    // Don't save a redacted response over the full original, even if it fits.
    const truncated = value.length > limit || value.includes('[REDACTED]');
    const end = value.length > limit && /[\uD800-\uDBFF]/u.test(value[limit - 1]) ? limit - 1 : limit;
    return { body: value.slice(0, end), truncated };
}
export function repository(data) {
    const name = text(data.full_name);
    if (!isRepository(name) || typeof data.private !== 'boolean')
        malformed();
    return {
        name, private: data.private,
        description: text(data.description ?? '').slice(0, 512),
        defaultBranch: text(data.default_branch ?? ''),
    };
}
export function label(data) {
    return text(data.name);
}
export function login(data) {
    const name = text(data.login);
    if (!isLogin(name))
        malformed();
    return name;
}
function author(data) {
    return data.user == null ? '' : login(row(data.user));
}
function wrongTarget() {
    throw new GhError('conflict', 'The repository or item changed. Reopen the intended target.');
}
/** Search and issue responses represent PRs via a nested pull_request object. */
export function entry(data, target, host, detail = false) {
    const pull = data.pull_request == null ? null : row(data.pull_request);
    if (!detail || target.kind === 'issue') {
        if ((target.kind === 'pr') !== Boolean(pull)) {
            throw new GhError('not-found', 'The item is not of the requested type.');
        }
        if (!detail && !matchesRepository(data.repository_url, target.repo, host))
            wrongTarget();
    }
    if (data.state !== 'open' && data.state !== 'closed')
        malformed();
    const merged = target.kind === 'pr' && (data.merged === true || data.merged_at != null || pull?.merged_at != null);
    const labels = data.labels ?? [];
    if (!Array.isArray(labels))
        malformed();
    return {
        number: count(data.number, 1), title: text(data.title), author: author(data),
        state: merged ? 'merged' : data.state,
        updatedAt: text(data.updated_at), comments: count(data.comments ?? 0),
        labels: labels.map(item => typeof item === 'string' ? item : label(row(item))),
        assignees: rows(data.assignees ?? []).map(login),
        draft: target.kind === 'pr' && data.draft === true,
    };
}
export function detail(data, target, host) {
    const item = entry(data, target, host, true);
    if (!matchesTarget(data, target.kind, target.repo, host))
        wrongTarget();
    if (item.number !== target.number || !Object.hasOwn(data, 'body'))
        malformed();
    const result = {
        ...item, ...excerpt(data.body, 65_536), createdAt: text(data.created_at),
    };
    if (target.kind === 'pr') {
        const base = row(data.base), head = row(data.head);
        const sha = text(head.sha);
        if (!isSha(sha))
            malformed();
        result.pull = {
            sha, base: text(base.ref), head: text(head.label || head.ref),
            additions: count(data.additions), deletions: count(data.deletions), files: count(data.changed_files),
            mergeable: typeof data.mergeable === 'boolean' ? data.mergeable : null,
            mergeStatus: text(data.mergeable_state ?? 'unknown'),
        };
    }
    return result;
}
export function isSha(value) {
    return typeof value === 'string' && /^(?:[a-f\d]{40}|[a-f\d]{64})$/iu.test(value);
}
export function commit(data) {
    if (!isSha(data.sha))
        malformed();
    const info = row(data.commit);
    return {
        sha: data.sha, title: text(info.message).split('\n', 1)[0].slice(0, 300),
        author: author({ user: data.author }), date: info.author ? text(row(info.author).date ?? '') : '',
    };
}
export function note(data) {
    // Reviews have submitted_at; issue comments and diff comments have created_at.
    const result = {
        id: count(data.id, 1), author: author(data), ...excerpt(data.body, 16_384),
        createdAt: text(data.submitted_at ?? data.created_at ?? ''),
    };
    if (isSha(data.commit_id) && data.submitted_at && ['APPROVED', 'COMMENTED', 'CHANGES_REQUESTED'].includes(String(data.state)))
        result.commit = data.commit_id;
    if (data.state != null)
        result.state = text(data.state);
    if (data.path != null)
        result.path = text(data.path);
    const line = data.line ?? data.original_line;
    if (line != null)
        result.line = count(line, 1);
    return result;
}
export function change(data) {
    const { body, truncated } = excerpt(data.patch, 60_000);
    const result = {
        path: text(data.filename), status: text(data.status),
        additions: count(data.additions), deletions: count(data.deletions),
        patch: data.patch == null ? null : body, truncated,
    };
    if (data.previous_filename != null)
        result.previous = text(data.previous_filename);
    return result;
}
function checkLink(raw) {
    if (typeof raw !== 'string' || raw.length > 2048 || !/^https:\/\//iu.test(raw)
        || /[\s\\\p{Cc}\p{Cf}]/u.test(raw) || redact(raw) !== raw || raw.includes('[REDACTED]'))
        return;
    try {
        const url = new URL(raw);
        if (url.protocol === 'https:' && !url.username && !url.password)
            return url.href;
    }
    catch { /* A broken third-party CI link should not hide the check itself. */ }
}
/** Only expose links under this repository's release pages, never signed asset URLs. */
function releaseLink(raw, root) {
    const url = checkLink(raw);
    if (!url || !url.toLowerCase().startsWith(root.toLowerCase()) || /[?#]/u.test(url))
        return;
    try {
        const path = decodeURIComponent(url.slice(root.length));
        if (/[\\\p{Cc}\p{Cf}]/u.test(path) || path.split('/').some(part => !part || part === '.' || part === '..')
            || redact(path) !== path || path.includes('[REDACTED]'))
            return;
        return { url, path };
    }
    catch { /* Ignore malformed escapes. */ }
}
export function release(data, root) {
    if (typeof data.draft !== 'boolean' || typeof data.prerelease !== 'boolean')
        malformed();
    const tag = text(data.tag_name ?? '');
    const link = releaseLink(data.html_url, root);
    // GitHub may assign a temporary URL to an unpublished draft without a final tag.
    if (!link || (link.path !== 'tag/' + tag && !(data.draft && /^tag\/untagged-[\w-]+$/u.test(link.path))))
        wrongTarget();
    const date = text(data.published_at ?? data.created_at);
    if (!Number.isFinite(Date.parse(date)))
        malformed();
    const files = rows(data.assets);
    const assets = [];
    for (const file of files.slice(0, 50)) {
        const download = releaseLink(file.browser_download_url, root);
        const name = text(file.name);
        if (!download || name.includes('/') || download.path !== 'download/' + tag + '/' + name)
            continue;
        assets.push({ name, size: count(file.size), url: download.url });
    }
    return {
        id: count(data.id, 1), tag, name: text(data.name ?? ''), date,
        author: data.author == null ? '' : login(row(data.author)),
        draft: data.draft, prerelease: data.prerelease, ...excerpt(data.body, 16_000),
        assets, assetCount: files.length, url: link.url,
    };
}
export function check(data) {
    const state = redact(text(data.state));
    const bucket = /^(?:NEUTRAL|SKIPPED)$/iu.test(state) ? 'skipping' : data.bucket;
    const result = {
        name: redact(text(data.name)), workflow: redact(text(data.workflow ?? '')), state,
        bucket: bucket === 'pass' || bucket === 'fail' || bucket === 'pending' || bucket === 'skipping' || bucket === 'cancel'
            ? bucket : 'unknown',
    };
    const link = checkLink(data.link);
    if (link)
        result.link = link;
    return result;
}
//# sourceMappingURL=projections.js.map