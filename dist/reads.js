/** The browser selects an operation and typed fields, never a CLI flag, host or endpoint. */
import { NOTES_PER_PAGE, MAX_PANEL_PAGES as MAX_PAGES } from './contracts.js';
import { githubHost } from './config.js';
import { isBranch } from './git.js';
import { imagePath, readImage, readSource } from './source.js';
import { GhError, ghApi, ghGraphql, ghFailure, isRepository, redact, runGh } from './gh.js';
import { change, check, commit, isSha, count, detail, entry, label, login, malformed, note, release, repository, row, rows, text } from './projections.js';
const TARGET = ['repo', 'kind', 'number'];
const FIELDS = {
    image: ['repo', 'sha', 'path'],
    source: ['repo', 'branch'], tree: ['repo', 'sha'], blob: ['repo', 'sha'], readme: ['repo', 'sha'],
    workflows: ['repo', 'page'], runs: ['repo', 'workflow', 'page'], jobs: ['repo', 'run', 'page'], log: ['repo', 'job'],
    branches: ['repo', 'page'], history: ['repo', 'sha', 'page'],
    commits: [...TARGET, 'page'], compare: ['repo', 'base', 'head', 'page'],
    threads: [...TARGET, 'cursor'],
    releases: ['repo', 'page'],
    repos: ['query', 'page'], repository: ['repo'],
    list: ['repo', 'kind', 'state', 'sort', 'filter', 'query', 'page'],
    detail: TARGET, notes: [...TARGET, 'section', 'page'], files: [...TARGET, 'page'], checks: TARGET,
    labels: ['repo', 'page'], assignees: ['repo', 'page'],
};
const SEARCH_SIZE = 25;
const SEARCH_LIMIT = 1000;
const FILES_SIZE = 10;
const FILES_LIMIT = 3000;
function invalid() {
    throw new GhError('validation', 'Invalid GitHub query, repository, item or page.');
}
function validate(req) {
    if (!req || typeof req !== 'object' || Array.isArray(req)
        || typeof req.op !== 'string' || !Object.hasOwn(FIELDS, req.op))
        invalid();
    const keys = req.op === 'repos' && req.scope !== undefined ? [...FIELDS.repos, 'scope'] : FIELDS[req.op];
    if (req.op === 'repos' && req.scope !== undefined && req.scope !== 'mine' && req.scope !== 'public')
        invalid();
    if (Object.keys(req).length !== keys.length + 1 || keys.some(key => !Object.hasOwn(req, key)))
        invalid();
    if ('repo' in req && !isRepository(req.repo))
        invalid();
    if ('kind' in req && req.kind !== 'issue' && req.kind !== 'pr')
        invalid();
    if ('number' in req && (!Number.isSafeInteger(req.number) || req.number < 1 || req.number > 2_147_483_647))
        invalid();
    if ('query' in req && (typeof req.query !== 'string' || req.query.length > 200
        || /[\p{Cc}\p{Cf}\p{Cs}]/u.test(req.query) || redact(req.query) !== req.query))
        invalid();
    if ('page' in req) {
        const max = req.op === 'list' || (req.op === 'repos' && req.query.trim()) ? SEARCH_LIMIT / SEARCH_SIZE
            : req.op === 'files' ? FILES_LIMIT / FILES_SIZE : MAX_PAGES;
        if (!Number.isSafeInteger(req.page) || req.page < 1 || req.page > max)
            invalid();
    }
    if (req.op === 'list') {
        if (!['open', 'closed', 'merged', 'all'].includes(req.state)
            || !['created', 'updated', 'comments'].includes(req.sort)
            || !['all', 'mine', 'assigned', 'review'].includes(req.filter)
            || (req.kind === 'issue' && (req.state === 'merged' || req.filter === 'review')))
            invalid();
    }
    const id = req.op === 'runs' ? req.workflow : req.op === 'jobs' ? req.run : req.op === 'log' ? req.job : 1;
    if (!Number.isSafeInteger(id) || id < 1)
        invalid();
    if (req.op === 'image' && (!isSha(req.sha) || !imagePath(req.path)))
        invalid();
    if (req.op === 'history' && req.sha !== null && !isSha(req.sha))
        invalid();
    if (req.op === 'source' && req.branch !== null && (typeof req.branch !== 'string' || !isBranch(req.branch)))
        invalid();
    if ((req.op === 'tree' || req.op === 'blob' || req.op === 'readme') && !isSha(req.sha))
        invalid();
    if (req.op === 'commits' && (req.kind !== 'pr' || req.page > 10))
        invalid();
    if (req.op === 'compare' && (!isSha(req.base) || !isSha(req.head)))
        invalid();
    if (req.op === 'threads' && (req.kind !== 'pr' || (req.cursor !== null &&
        (typeof req.cursor !== 'string' || !cursorPattern.test(req.cursor)))))
        invalid();
    if (req.op === 'notes' && !['comments', 'reviews', 'inline'].includes(req.section))
        invalid();
    if ((req.op === 'checks' || req.op === 'files' || (req.op === 'notes' && req.section !== 'comments'))
        && req.kind !== 'pr')
        invalid();
}
/** Treat input as text. Neither search qualifiers nor OR can widen the fixed repository scope. */
function literal(query) {
    const words = query.normalize('NFKC').replace(/["\\]/gu, ' ').trim().replace(/\s+/gu, ' ');
    if (!words || words.length > 200)
        invalid();
    return '"' + words + '"';
}
function issueQuery(req) {
    const terms = ['repo:' + req.repo, 'is:' + req.kind];
    if (req.state !== 'all')
        terms.push('is:' + req.state);
    if (req.kind === 'pr' && req.state === 'closed')
        terms.push('is:unmerged');
    if (req.filter === 'mine')
        terms.push('author:@me');
    if (req.filter === 'assigned')
        terms.push('assignee:@me');
    if (req.filter === 'review')
        terms.push('review-requested:@me');
    if (req.query.trim())
        terms.push(literal(req.query));
    return terms.join(' ');
}
function searchResults(value, page, project) {
    const response = row(value);
    const total = count(response.total_count);
    const data = rows(response.items);
    if (data.length > SEARCH_SIZE)
        malformed();
    return {
        items: data.map(project), total,
        more: data.length > 0 && page * SEARCH_SIZE < Math.min(total, SEARCH_LIMIT),
        incomplete: response.incomplete_results === true || total > SEARCH_LIMIT,
    };
}
const cursorPattern = /^[a-zA-Z0-9+/=_-]{1,1024}$/u;
async function checks(target, opts, cli) {
    const result = await cli.run([
        'pr', 'checks', String(target.number), '--repo', githubHost(opts.host) + '/' + target.repo,
        '--json', 'name,workflow,state,bucket,link',
    ], opts);
    if (result.code !== 0) {
        // CLI versions differ on the exit status of pending/failed checks.
        if (result.code === 1 && /^no checks reported on the '.+' branch$/u.test(result.stderr.trim()))
            return [];
        if (![1, 8].includes(result.code) || result.stderr.trim() || !result.stdout.trimStart().startsWith('[')) {
            throw ghFailure(result);
        }
    }
    let parsed;
    try {
        parsed = JSON.parse(result.stdout);
    }
    catch {
        malformed();
    }
    const data = rows(parsed);
    if (!data.length && result.code !== 0)
        throw ghFailure(result);
    return data.map(check);
}
/** All read operations use a single bounded page. Tests substitute a recording transport. */
export async function readGitHub(request, opts, cli = { graphql: ghGraphql, api: ghApi, run: runGh }) {
    validate(request);
    const get = (path) => cli.api(path, opts);
    async function page(path, index, size, project, max = MAX_PAGES) {
        const params = new URLSearchParams({ per_page: String(size), page: String(index) });
        const data = rows(await get(path + (path.includes('?') ? '&' : '?') + params));
        if (data.length > size)
            malformed();
        const result = { items: data.map(project), more: data.length === size && index < max };
        if (data.length === size && index === max)
            result.incomplete = true;
        return result;
    }
    if (request.op === 'repos') {
        const query = request.query.trim();
        const { scope } = request;
        if (scope === 'mine' && !opts.login)
            invalid();
        if (!query) {
            if (scope === 'public')
                invalid();
            return page('user/repos?' + (scope === 'mine' ? 'type=owner&' : '') + 'sort=pushed&direction=desc', request.page, SEARCH_SIZE, repository);
        }
        if (isRepository(query)) {
            if (request.page !== 1)
                invalid();
            const data = row(await get('repos/' + query));
            const item = repository(data);
            const include = scope === 'mine' ? item.name.split('/')[0].toLowerCase() === opts.login.toLowerCase()
                : scope !== 'public' || (!item.private && (data.visibility ?? 'public') === 'public');
            return { items: include ? [item] : [], more: false };
        }
        const filter = scope === 'mine' ? ' user:' + opts.login : scope === 'public' ? ' is:public' : '';
        const params = new URLSearchParams({
            q: literal(query) + ' in:name fork:true' + filter, per_page: String(SEARCH_SIZE), page: String(request.page),
        });
        return searchResults(await get('search/repositories?' + params), request.page, repository);
    }
    const repoPath = 'repos/' + request.repo;
    switch (request.op) {
        case 'image': return readImage(request, opts, cli);
        case 'source':
        case 'tree':
        case 'blob':
        case 'readme':
            return readSource(request, get, opts.maxReadChars);
        case 'workflows':
        case 'runs':
        case 'jobs': {
            const path = request.op === 'workflows' ? 'workflows' : request.op === 'runs'
                ? 'workflows/' + request.workflow + '/runs' : 'runs/' + request.run + '/jobs';
            const result = row(await get(repoPath + '/actions/' + path + '?per_page=25&page=' + request.page));
            const data = rows(result[request.op === 'runs' ? 'workflow_runs' : request.op]);
            if (data.length > 25)
                malformed();
            const total = count(result.total_count);
            const more = data.length > 0 && request.page * 25 < total && request.page < MAX_PAGES;
            const state = (d) => text(d.conclusion ?? d.status).slice(0, 50);
            if (request.op === 'workflows')
                return { more, items: data.map(d => ({
                        id: count(d.id, 1), name: text(d.name), state: text(d.state), path: text(d.path),
                    })) };
            if (request.op === 'runs')
                return { more, items: data.map(d => ({
                        id: count(d.id, 1), name: text(d.display_title || d.name), branch: text(d.head_branch ?? ''), state: state(d), date: text(d.created_at),
                    })) };
            return { more, items: data.map(d => ({
                    id: count(d.id, 1), name: text(d.name), state: state(d),
                    steps: rows(d.steps ?? []).map(s => ({ name: text(s.name), state: state(s), start: text(s.started_at ?? ''), end: text(s.completed_at ?? '') })),
                })) };
        }
        case 'log': {
            const result = await cli.run(['api', repoPath + '/actions/jobs/' + request.job + '/logs',
                '--hostname', githubHost(opts.host), '--method', 'GET'], { ...opts, logTailChars: 48000 });
            if (result.code) {
                const error = ghFailure(result);
                if (error.code === 'not-found' || /HTTP 410/u.test(result.stderr))
                    throw new GhError('expiredLog', 'Log unavailable');
                throw error;
            }
            return { tail: result.stdout, truncated: !!result.truncated };
        }
        case 'branches': return page(repoPath + '/branches', request.page, 25, data => {
            const sha = row(data.commit).sha;
            if (!isSha(sha))
                malformed();
            return { name: text(data.name), sha };
        });
        case 'history': return page(repoPath + '/commits' + (request.sha ? '?sha=' + request.sha : ''), request.page, 25, commit);
        case 'commits': return page(repoPath + '/pulls/' + request.number + '/commits', request.page, 25, commit, 10);
        case 'compare': {
            const data = row(await get(repoPath + '/compare/' + request.base + '...' + request.head + '?per_page=25&page=' + request.page));
            const { status } = data;
            if (status !== 'ahead' && status !== 'identical' && status !== 'diverged' && status !== 'behind')
                malformed();
            const items = rows(data.commits).map(commit);
            const files = request.page === 1 ? rows(data.files).map(change) : [];
            if (items.length > 25 || files.length > 300)
                malformed();
            const total = count(data.total_commits);
            return { status, total, items, files, incomplete: files.length === 300 || total > MAX_PAGES * 25 };
        }
        case 'threads': {
            const [owner, name] = request.repo.split('/');
            const result = await cli.graphql('query($owner:String!,$name:String!,$number:Int!,$limit:Int!,$after:String){repository(owner:$owner,name:$name){'
                + 'pullRequest(number:$number){reviewThreads(first:$limit,after:$after){pageInfo{hasNextPage endCursor}'
                + 'nodes{id isResolved isOutdated path line originalLine comments(first:10){pageInfo{hasNextPage} nodes{author{login} body diffHunk}}}}}}}', { owner, name, number: request.number, limit: 10, after: request.cursor }, opts);
            const connection = row(row(row(row(result).repository).pullRequest).reviewThreads);
            const info = row(connection.pageInfo);
            const next = info.hasNextPage ? text(info.endCursor) : null;
            const nodes = rows(connection.nodes);
            if (typeof info.hasNextPage !== 'boolean' || nodes.length > 10 ||
                (next !== null && (!cursorPattern.test(next) || next === request.cursor || !nodes.length)))
                malformed();
            const items = nodes.map(node => {
                const comments = row(node.comments);
                const list = rows(comments.nodes);
                if (list.length > 10 || typeof node.isResolved !== 'boolean' || typeof node.isOutdated !== 'boolean')
                    malformed();
                const line = node.line ?? node.originalLine;
                const patch = text(list[0]?.diffHunk ?? '');
                return {
                    id: text(node.id), resolved: node.isResolved, outdated: node.isOutdated, path: text(node.path),
                    line: line == null ? undefined : count(line, 1), patch: patch.slice(-2400),
                    comments: list.map(c => ({ author: c.author ? text(row(c.author).login) : '', body: text(c.body).slice(0, 2000) })),
                    truncated: !!row(comments.pageInfo).hasNextPage || patch.length > 2400 || list.some(c => text(c.body).length > 2000),
                };
            });
            return { items, next };
        }
        case 'releases': {
            const root = 'https://' + githubHost(opts.host) + '/' + request.repo + '/releases/';
            return page(repoPath + '/releases', request.page, 10, data => release(data, root));
        }
        case 'repository': return repository(row(await get(repoPath)));
        case 'labels': return page(repoPath + '/labels', request.page, 50, label);
        case 'assignees': return page(repoPath + '/assignees', request.page, 50, login);
        case 'list': {
            const params = new URLSearchParams({
                q: issueQuery(request), sort: request.sort, order: 'desc',
                per_page: String(SEARCH_SIZE), page: String(request.page),
            });
            return searchResults(await get('search/issues?' + params), request.page, data => entry(data, request, opts.host));
        }
        case 'detail': {
            const path = repoPath + (request.kind === 'issue' ? '/issues/' : '/pulls/') + request.number;
            return detail(row(await get(path)), request, opts.host);
        }
        case 'notes': {
            const path = request.section === 'comments' ? repoPath + '/issues/' + request.number + '/comments'
                : repoPath + '/pulls/' + request.number + (request.section === 'reviews' ? '/reviews' : '/comments');
            return page(path, request.page, NOTES_PER_PAGE, note);
        }
        case 'files': return page(repoPath + '/pulls/' + request.number + '/files', request.page, FILES_SIZE, change, FILES_LIMIT / FILES_SIZE);
        case 'checks': return checks(request, opts, cli);
    }
}
//# sourceMappingURL=reads.js.map