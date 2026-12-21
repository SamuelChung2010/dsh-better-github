/** Repository tools return compact projections and explicit continuations. */
import { ghApi, isLogin, isRepository, redact } from '../gh.js';
import { OUTPUT, cap, encodedLength, encodedSlice, err, isRepoPath, optionalInt, optionalString, pageFields, pagination, parameters, repoField, resolveRepo, requireAuth, } from './shared.js';
function repository(item) {
    return {
        repo: item.full_name, description: item.description ?? '', private: item.private,
        language: item.language ?? '', stars: item.stargazers_count, updatedAt: item.updated_at, url: item.html_url,
    };
}
export function accountTool(runtime) {
    return {
        name: 'bgh_account',
        description: 'Show the active GitHub account, host and granted scopes. Profile and organization details are optional.',
        parameters: parameters({
            includeOrgs: { type: 'boolean' }, includeProfile: { type: 'boolean' }, ...pageFields,
        }),
        output: OUTPUT,
        timeoutMs: 30_000,
        async execute(args, exec) {
            const auth = await requireAuth(runtime, exec);
            if (!auth.ok)
                return auth.error;
            const { host, login, scopes } = auth.auth;
            const opts = { host, signal: exec.signal, timeoutMs: runtime.config.commandTimeoutMs };
            const result = { status: 'ok', connected: true, host, login, scopes, credentialSource: auth.source };
            if (args.includeProfile) {
                const { name, company, html_url, public_repos } = await ghApi('user', opts);
                result.profile = { name, company, html_url, public_repos };
            }
            if (args.includeOrgs) {
                const page = pagination(args);
                const orgs = await ghApi('user/orgs?' + page.query, opts);
                result.orgs = orgs.map(org => org.login);
                Object.assign(result, page.meta(orgs.length));
            }
            return result;
        },
    };
}
async function findRepositories(query, args, opts) {
    const page = pagination(args);
    const data = await ghApi('search/repositories?q=' + encodeURIComponent(query) + '&' + page.query, opts);
    return {
        ...page.meta(data.items.length, Math.min(data.total_count, 1000)),
        incomplete: data.incomplete_results || data.total_count > 1000,
        items: data.items.map(repository),
    };
}
export function repoTool(runtime) {
    return {
        name: 'bgh_repo',
        description: 'View a GitHub repo, list accessible repositories or search by name and GitHub qualifiers.',
        parameters: parameters({
            action: { type: 'string', enum: ['view', 'list', 'search'] }, repo: repoField, owner: { type: 'string' },
            query: { type: 'string' }, ...pageFields,
        }),
        output: OUTPUT,
        timeoutMs: 60_000,
        async execute(args, exec) {
            const auth = await requireAuth(runtime, exec);
            if (!auth.ok)
                return auth.error;
            const opts = { host: auth.auth.host, signal: exec.signal, timeoutMs: runtime.config.commandTimeoutMs };
            const action = args.action ?? 'view';
            if (action === 'search' || (action === 'list' && args.owner)) {
                if (action === 'list' && !isLogin(args.owner))
                    return err('bad-args', 'Invalid repository owner.');
                const query = action === 'search' ? optionalString(args, 'query') : 'user:' + String(args.owner) + ' fork:true';
                if (!query)
                    return err('bad-args', 'Provide a repository query.');
                const { items, ...meta } = await findRepositories(query, args, opts);
                return { status: 'ok', action, ...meta, repositories: items };
            }
            if (action === 'list') {
                const page = pagination(args);
                const list = await ghApi('user/repos?sort=updated&' + page.query, opts);
                return { status: 'ok', action, ...page.meta(list.length), repositories: list.map(repository) };
            }
            const resolution = await resolveRepo(runtime, exec, args.repo);
            if (!resolution.ok)
                return resolution.error;
            const data = await ghApi('repos/' + resolution.repo, opts);
            return {
                status: 'ok', action, ...repository(data), defaultBranch: data.default_branch, forks: data.forks_count,
                license: data.license?.name ?? '', topics: data.topics ?? [], pushedAt: data.pushed_at,
            };
        },
    };
}
export function fileTool(runtime) {
    return {
        name: 'bgh_file',
        description: 'List a directory by page or read UTF-8 text at a ref. Resume with nextLine as startLine and any nextColumn as startColumn (both 1-based).',
        parameters: parameters({
            repo: repoField, path: { type: 'string', description: 'Relative path, empty for repository root.' },
            ref: { type: 'string' }, startLine: { type: 'integer' }, endLine: { type: 'integer' },
            startColumn: { type: 'integer', description: 'UTF-16 column for an exceptionally long first line.' }, ...pageFields,
        }),
        output: OUTPUT,
        timeoutMs: 60_000,
        async execute(args, exec) {
            const path = optionalString(args, 'path') ?? '';
            if (path && !isRepoPath(path))
                return err('bad-args', 'Use a repository-relative file path.');
            const start = optionalInt(args, 'startLine', 1, Number.MAX_SAFE_INTEGER);
            const end = optionalInt(args, 'endLine', Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER);
            const column = optionalInt(args, 'startColumn', 1, Number.MAX_SAFE_INTEGER);
            if (end < start)
                return err('bad-args', 'endLine must be greater than or equal to startLine.');
            const auth = await requireAuth(runtime, exec);
            if (!auth.ok)
                return auth.error;
            const resolution = await resolveRepo(runtime, exec, args.repo);
            if (!resolution.ok)
                return resolution.error;
            const ref = optionalString(args, 'ref');
            const endpoint = 'repos/' + resolution.repo + '/contents/' + path.split('/').map(encodeURIComponent).join('/');
            const data = await ghApi(endpoint + (ref ? '?ref=' + encodeURIComponent(ref) : ''), { host: auth.auth.host, signal: exec.signal, timeoutMs: runtime.config.commandTimeoutMs });
            const result = { status: 'ok', repo: resolution.repo, path: path || '/' };
            if (Array.isArray(data)) {
                const page = pagination(args);
                const entries = page.slice(data)
                    .map(({ name, path, type, size, sha }) => ({ name, path, type, size, sha }));
                return { ...result, kind: 'directory', entries, ...page.meta(entries.length, data.length), truncated: data.length >= 1000 };
            }
            const item = { ...result, sha: data.sha, size: data.size };
            // GitHub can return signed download URLs for private files. Never put those in context.
            if (data.type === 'submodule' || data.submodule_git_url)
                return { ...item, kind: 'submodule' };
            if (data.encoding !== 'base64' || typeof data.content !== 'string') {
                return { ...item, kind: 'binary', note: 'No inline data. The file may be too large.' };
            }
            const buffer = Buffer.from(data.content, 'base64');
            if (buffer.includes(0))
                return { ...item, kind: 'binary' };
            const lines = redact(buffer.toString('utf8')).split('\n');
            const first = lines[start - 1];
            if (first === undefined || column > first.length + 1 || /[\uDC00-\uDFFF]/u.test(first[column - 1] ?? '')) {
                return err('bad-args', 'The requested starting line or column is outside the file or splits a Unicode character.');
            }
            const info = { ...item, kind: 'file', startLine: start, startColumn: column, totalLines: lines.length };
            // Reserve the largest possible cursor before counting escaped text and '\n' separators.
            const overhead = JSON.stringify({
                ...info, content: '', truncated: false, nextLine: lines.length, nextColumn: first.length + 1,
            }).length;
            let remaining = runtime.config.maxReadChars - overhead;
            let next = start;
            const parts = [];
            while (next <= Math.min(end, lines.length)) {
                const line = next === start ? first.slice(column - 1) : lines[next - 1];
                const cost = encodedLength(line) + (parts.length ? 2 : 0);
                if (cost > remaining) {
                    if (parts.length)
                        break;
                    const content = encodedSlice(line, remaining);
                    if (!content)
                        return err('output-limit', 'Increase maxReadChars to fit the file metadata and at least one character.');
                    return { ...info, content, truncated: true, nextLine: start, nextColumn: column + content.length };
                }
                parts.push(line);
                remaining -= cost;
                next++;
            }
            return {
                ...info, content: parts.join('\n'), truncated: next <= lines.length,
                ...next <= lines.length ? { nextLine: next } : {},
            };
        },
    };
}
export function treeTool(runtime) {
    return {
        name: 'bgh_tree',
        description: 'List a GitHub repository tree at a ref. Use path prefixes and short pages to find files.',
        parameters: parameters({
            repo: repoField, ref: { type: 'string' }, recursive: { type: 'boolean' }, prefix: { type: 'string' },
            page: pageFields.page, maxEntries: { type: 'integer', description: 'Page size, default 200, max 2000.' },
        }),
        output: OUTPUT,
        timeoutMs: 60_000,
        async execute(args, exec) {
            const auth = await requireAuth(runtime, exec);
            if (!auth.ok)
                return auth.error;
            const resolution = await resolveRepo(runtime, exec, args.repo);
            if (!resolution.ok)
                return resolution.error;
            const ref = optionalString(args, 'ref') ?? 'HEAD';
            const data = await ghApi('repos/' + resolution.repo + '/git/trees/' + encodeURIComponent(ref) + (args.recursive === false ? '' : '?recursive=1'), { host: auth.auth.host, signal: exec.signal, timeoutMs: runtime.config.commandTimeoutMs });
            const size = optionalInt(args, 'maxEntries', 200, 2000);
            const page = optionalInt(args, 'page', 1, Number.MAX_SAFE_INTEGER);
            const prefix = optionalString(args, 'prefix');
            const all = prefix ? data.tree.filter(entry => entry.path.startsWith(prefix)) : data.tree;
            const entries = all.slice((page - 1) * size, page * size).map(({ path, type, size }) => ({ path, type, size }));
            const more = page * size < all.length;
            return {
                status: 'ok', repo: resolution.repo, ref, sha: data.sha, truncated: !!data.truncated || more,
                count: entries.length, entries, page, ...more ? { nextPage: page + 1 } : {},
            };
        },
    };
}
function summary(item) {
    return {
        sha: item.sha, message: cap(item.commit.message.split('\n')[0] ?? '', 500),
        author: item.commit.author?.name, date: item.commit.author?.date, url: item.html_url,
    };
}
export function searchTool(runtime) {
    return {
        name: 'bgh_search',
        description: 'Search GitHub with qualifiers, e.g. repo:owner/name is:open. Results are paged and limited by GitHub to 1000.',
        parameters: parameters({
            kind: { type: 'string', enum: ['code', 'issues', 'prs', 'commits', 'repos'] }, query: { type: 'string' }, ...pageFields,
        }, ['query']),
        output: OUTPUT,
        timeoutMs: 60_000,
        async execute(args, exec) {
            const auth = await requireAuth(runtime, exec);
            if (!auth.ok)
                return auth.error;
            const opts = { host: auth.auth.host, signal: exec.signal, timeoutMs: runtime.config.commandTimeoutMs };
            const kind = args.kind ?? 'code';
            const query = args.query;
            if (kind === 'repos') {
                const { items, ...meta } = await findRepositories(query, args, opts);
                return { status: 'ok', kind, ...meta, results: items };
            }
            const page = pagination(args);
            const qualifier = kind === 'prs' ? ' is:pr' : kind === 'issues' ? ' is:issue' : '';
            const path = 'search/' + (qualifier ? 'issues' : String(kind)) + '?q=' + encodeURIComponent(query + qualifier) + '&' + page.query;
            const data = await ghApi(path, opts);
            const results = data.items.map(item => {
                const name = item.repository?.full_name ?? item.repository_url?.split('/').slice(-2).join('/') ?? '';
                const repo = isRepository(name) ? name : '';
                if (kind === 'code')
                    return { repo, path: item.path, url: item.html_url };
                if (kind === 'commits')
                    return { repo, ...summary(item) };
                return { repo, number: item.number, title: item.title, state: item.state, updatedAt: item.updated_at, url: item.html_url };
            });
            return {
                status: 'ok', kind, ...page.meta(results.length, Math.min(data.total_count, 1000)),
                incomplete: data.incomplete_results || data.total_count > 1000, results,
            };
        },
    };
}
export function commitTool(runtime) {
    return {
        name: 'bgh_commit',
        description: 'Read a commit (sha), list history (ref/path), or compare two refs (base/head). Request includePatch for code.',
        parameters: parameters({
            action: { type: 'string', enum: ['get', 'list', 'compare'] }, repo: repoField, sha: { type: 'string' },
            ref: { type: 'string' }, path: { type: 'string' }, base: { type: 'string' }, head: { type: 'string' },
            includePatch: { type: 'boolean' }, ...pageFields,
        }),
        output: OUTPUT,
        timeoutMs: 60_000,
        async execute(args, exec) {
            const auth = await requireAuth(runtime, exec);
            if (!auth.ok)
                return auth.error;
            const resolution = await resolveRepo(runtime, exec, args.repo);
            if (!resolution.ok)
                return resolution.error;
            const opts = { host: auth.auth.host, signal: exec.signal, timeoutMs: runtime.config.commandTimeoutMs };
            const action = args.action ?? 'get';
            const page = pagination(args);
            const baseUrl = 'repos/' + resolution.repo;
            const result = { status: 'ok', action, repo: resolution.repo };
            let remaining = runtime.config.maxDiffChars;
            let diffTruncated = false;
            const files = (items) => (items ?? []).map(file => {
                if (args.includePatch && file.patch && file.patch.length > remaining)
                    diffTruncated = true;
                const part = args.includePatch && file.patch && remaining > 0 ? cap(file.patch, remaining) : undefined;
                if (part)
                    remaining -= part.length;
                return { path: file.filename, status: file.status, additions: file.additions, deletions: file.deletions, patch: part };
            });
            if (action === 'compare') {
                const base = optionalString(args, 'base'), head = optionalString(args, 'head');
                if (!base || !head)
                    return err('bad-args', 'Comparisons require base and head.');
                const data = await ghApi(baseUrl + '/compare/' + encodeURIComponent(base) + '...' + encodeURIComponent(head) + '?' + page.query, opts);
                return {
                    ...result, base, head, comparison: data.status, aheadBy: data.ahead_by, behindBy: data.behind_by, totalCommits: data.total_commits,
                    ...page.meta(data.commits.length, data.total_commits), commits: data.commits.map(summary), files: files(data.files), diffTruncated,
                };
            }
            if (action === 'list') {
                const params = new URLSearchParams(page.query);
                if (args.path)
                    params.set('path', String(args.path));
                if (args.ref)
                    params.set('sha', String(args.ref));
                const commits = await ghApi(baseUrl + '/commits?' + params.toString(), opts);
                return { ...result, ...page.meta(commits.length), commits: commits.map(summary) };
            }
            const sha = optionalString(args, 'sha') ?? optionalString(args, 'ref');
            if (!sha)
                return err('bad-args', 'Specify a commit sha or ref.');
            const item = await ghApi(baseUrl + '/commits/' + encodeURIComponent(sha) + '?' + page.query, opts);
            return {
                ...result, ...summary(item), message: item.commit.message, stats: item.stats,
                ...page.meta(item.files?.length ?? 0), files: files(item.files), diffTruncated,
            };
        },
    };
}
//# sourceMappingURL=repos.js.map