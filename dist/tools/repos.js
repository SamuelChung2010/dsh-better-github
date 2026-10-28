/**
 * Account, repository, file, tree, search, and commit tools.
 * @module dsh-github/tools/repos
 */
import { ghApi, ghJson, webBase } from '../gh.js';
import { OUTPUT, cap, err, optionalBool, optionalInt, optionalString, requiredString, resolveRepo, requireAuth, } from './shared.js';
/**
 * `gh_account` — who is connected and what the credential can do.
 * @param runtime - plugin runtime.
 * @returns the tool definition.
 */
export function accountTool(runtime) {
    return {
        name: 'gh_account',
        description: 'Report the connected GitHub account: login, host, granted scopes, credential source, and the user profile. '
            + 'Call this first when a GitHub call fails with an authentication error.',
        parameters: {
            type: 'object',
            additionalProperties: false,
            properties: {
                includeOrgs: { type: 'boolean', description: 'Also list the organizations the account belongs to.' },
            },
        },
        output: OUTPUT,
        timeoutMs: 30_000,
        async execute(args, exec) {
            const auth = await requireAuth(runtime, exec);
            if (!auth.ok)
                return auth.error;
            const record = auth.auth;
            const token = record.token;
            const host = record.host;
            const opts = { token, host, signal: exec.signal };
            let profile = null;
            try {
                profile = await ghApi('user', opts);
            }
            catch {
                profile = null;
            }
            let orgs;
            if (optionalBool(args, 'includeOrgs')) {
                orgs = await ghApi('user/orgs', { ...opts, paginate: true }).catch(() => []);
            }
            return {
                status: 'ok',
                connected: true,
                host,
                login: record.login !== '' ? record.login : profile?.login ?? '',
                scopes: record.scopes,
                tokenType: record.tokenType,
                credentialSource: auth.source,
                profile: profile ?? undefined,
                ...orgs !== undefined ? { orgs: orgs.map((org) => org.login) } : {},
            };
        },
    };
}
/**
 * `gh_repo` — inspect, list, or search repositories.
 * @param runtime - plugin runtime.
 * @returns the tool definition.
 */
export function repoTool(runtime) {
    return {
        name: 'gh_repo',
        description: 'Work with repositories: `view` one repository, `list` the connected account\'s repositories, or `search` all of GitHub. '
            + 'Use this to browse repositories other than the current workspace.',
        parameters: {
            type: 'object',
            additionalProperties: false,
            properties: {
                action: { type: 'string', enum: ['view', 'list', 'search'], description: 'What to do. Defaults to `view`.' },
                repo: { type: 'string', description: 'Repository as `owner/repo` for `view`.' },
                owner: { type: 'string', description: 'Owner to list repositories for (defaults to the connected account).' },
                query: { type: 'string', description: 'Search query for `search`.' },
                limit: { type: 'integer', description: 'Maximum results (default 20, max 100).' },
            },
        },
        output: OUTPUT,
        timeoutMs: 60_000,
        async execute(args, exec) {
            const auth = await requireAuth(runtime, exec);
            if (!auth.ok)
                return auth.error;
            const opts = { token: auth.auth.token, host: auth.auth.host, signal: exec.signal };
            const action = optionalString(args, 'action') ?? 'view';
            const limit = optionalInt(args, 'limit', 20, 100);
            if (action === 'search') {
                const query = requiredString(args, 'query');
                if (query === null)
                    return err('bad-args', '`query` is required for `search`', 'Pass a GitHub repository search query.');
                const items = await ghJson(['search', 'repos', query, '--limit', String(limit), '--json', 'fullName,description,stargazersCount,updatedAt,url,isPrivate'], opts);
                return {
                    status: 'ok',
                    action,
                    count: items.length,
                    repositories: items.map((item) => ({
                        repo: item.fullName ?? item.nameWithOwner ?? '',
                        description: item.description ?? '',
                        private: item.isPrivate === true,
                        stars: item.stargazersCount ?? 0,
                        updatedAt: item.updatedAt ?? '',
                        url: item.url ?? '',
                    })),
                };
            }
            if (action === 'list') {
                const owner = optionalString(args, 'owner');
                const cmd = ['repo', 'list'];
                if (owner !== undefined)
                    cmd.push(owner);
                cmd.push('--limit', String(limit), '--json', 'nameWithOwner,description,isPrivate,updatedAt,primaryLanguage,url');
                const items = await ghJson(cmd, opts);
                return {
                    status: 'ok',
                    action,
                    count: items.length,
                    repositories: items.map((item) => ({
                        repo: item.nameWithOwner ?? '',
                        description: item.description ?? '',
                        private: item.isPrivate === true,
                        language: item.primaryLanguage?.name ?? '',
                        updatedAt: item.updatedAt ?? '',
                        url: item.url ?? '',
                    })),
                };
            }
            const resolution = await resolveRepo(runtime, exec, args.repo);
            if (!resolution.ok)
                return resolution.error;
            const repo = await ghJson(['repo', 'view', resolution.repo, '--json', 'nameWithOwner,description,defaultBranchRef,isPrivate,stargazerCount,forkCount,url,updatedAt,pushedAt,primaryLanguage,licenseInfo,repositoryTopics'], opts);
            return {
                status: 'ok',
                action,
                repo: repo.nameWithOwner ?? resolution.repo,
                description: repo.description ?? '',
                private: repo.isPrivate === true,
                defaultBranch: repo.defaultBranchRef?.name ?? '',
                stars: repo.stargazerCount ?? 0,
                forks: repo.forkCount ?? 0,
                language: repo.primaryLanguage?.name ?? '',
                license: repo.licenseInfo?.name ?? '',
                topics: (repo.repositoryTopics ?? []).map((topic) => topic.name ?? '').filter(Boolean),
                updatedAt: repo.updatedAt ?? '',
                pushedAt: repo.pushedAt ?? '',
                url: repo.url ?? `${webBase(auth.auth.host)}/${resolution.repo}`,
            };
        },
    };
}
/**
 * `gh_file` — read a file or list a directory in any repository.
 * @param runtime - plugin runtime.
 * @returns the tool definition.
 */
export function fileTool(runtime) {
    return {
        name: 'gh_file',
        description: 'Read a file (UTF-8 text or metadata for binaries) or list a directory in any repository the account can see, at any ref. '
            + 'Use `gh_tree` for a whole repository tree and `gh_search` for code search.',
        parameters: {
            type: 'object',
            additionalProperties: false,
            properties: {
                repo: { type: 'string', description: 'Repository as `owner/repo` (defaults to the workspace remote).' },
                path: { type: 'string', description: 'Repository-relative path. Empty means the repository root.' },
                ref: { type: 'string', description: 'Branch, tag, or commit SHA. Defaults to the default branch.' },
            },
        },
        output: OUTPUT,
        timeoutMs: 60_000,
        async execute(args, exec) {
            const auth = await requireAuth(runtime, exec);
            if (!auth.ok)
                return auth.error;
            const resolution = await resolveRepo(runtime, exec, args.repo);
            if (!resolution.ok)
                return resolution.error;
            const path = optionalString(args, 'path') ?? '';
            const ref = optionalString(args, 'ref');
            const query = ref !== undefined ? `?ref=${encodeURIComponent(ref)}` : '';
            const endpoint = `repos/${resolution.repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}${query}`;
            const data = await ghApi(endpoint, { token: auth.auth.token, host: auth.auth.host, signal: exec.signal });
            if (Array.isArray(data)) {
                return {
                    status: 'ok',
                    kind: 'directory',
                    repo: resolution.repo,
                    path: path === '' ? '/' : path,
                    entries: data.map((entry) => ({
                        name: entry.name ?? '',
                        path: entry.path ?? '',
                        type: entry.type ?? '',
                        size: entry.size ?? 0,
                        sha: entry.sha ?? '',
                    })),
                };
            }
            if (data.type === 'dir') {
                return { status: 'ok', kind: 'directory', repo: resolution.repo, path: data.path ?? path, entries: [] };
            }
            if (data.type === 'submodule') {
                return { status: 'ok', kind: 'submodule', repo: resolution.repo, path: data.path ?? path, url: data.submodule_git_url ?? '' };
            }
            const encoding = data.encoding ?? '';
            if (encoding !== 'base64' || typeof data.content !== 'string') {
                return {
                    status: 'ok',
                    kind: 'binary',
                    repo: resolution.repo,
                    path: data.path ?? path,
                    size: data.size ?? 0,
                    sha: data.sha ?? '',
                    downloadUrl: data.download_url ?? '',
                    note: 'the contents API did not return inline text (binary or too large)',
                };
            }
            const buffer = Buffer.from(data.content, 'base64');
            const isBinary = buffer.subarray(0, 8_000).includes(0);
            if (isBinary) {
                return {
                    status: 'ok',
                    kind: 'binary',
                    repo: resolution.repo,
                    path: data.path ?? path,
                    size: data.size ?? buffer.length,
                    sha: data.sha ?? '',
                    downloadUrl: data.download_url ?? '',
                };
            }
            return {
                status: 'ok',
                kind: 'file',
                repo: resolution.repo,
                path: data.path ?? path,
                sha: data.sha ?? '',
                size: data.size ?? buffer.length,
                content: cap(buffer.toString('utf8'), runtime.config.maxReadChars),
            };
        },
    };
}
/**
 * `gh_tree` — list a repository tree at a ref.
 * @param runtime - plugin runtime.
 * @returns the tool definition.
 */
export function treeTool(runtime) {
    return {
        name: 'gh_tree',
        description: 'List the file tree of a repository at a branch, tag, or commit. Use it to discover paths before `gh_file`.',
        parameters: {
            type: 'object',
            additionalProperties: false,
            properties: {
                repo: { type: 'string', description: 'Repository as `owner/repo` (defaults to the workspace remote).' },
                ref: { type: 'string', description: 'Branch, tag, or SHA. Defaults to the repository default branch.' },
                recursive: { type: 'boolean', description: 'Walk subdirectories (default true).' },
                maxEntries: { type: 'integer', description: 'Maximum entries to return (default 2000).' },
            },
        },
        output: OUTPUT,
        timeoutMs: 60_000,
        async execute(args, exec) {
            const auth = await requireAuth(runtime, exec);
            if (!auth.ok)
                return auth.error;
            const resolution = await resolveRepo(runtime, exec, args.repo);
            if (!resolution.ok)
                return resolution.error;
            const opts = { token: auth.auth.token, host: auth.auth.host, signal: exec.signal };
            const ref = optionalString(args, 'ref') ?? await (async () => {
                const repo = await ghApi(`repos/${resolution.repo}`, opts);
                return repo.default_branch ?? 'HEAD';
            })();
            const recursive = args.recursive !== false;
            const suffix = recursive ? '?recursive=1' : '';
            const tree = await ghApi(`repos/${resolution.repo}/git/trees/${encodeURIComponent(ref)}${suffix}`, opts);
            const max = optionalInt(args, 'maxEntries', 2_000, 20_000);
            const entries = (tree.tree ?? []).slice(0, max);
            return {
                status: 'ok',
                repo: resolution.repo,
                ref,
                sha: tree.sha ?? '',
                truncated: tree.truncated === true || (tree.tree?.length ?? 0) > entries.length,
                count: entries.length,
                entries: entries.map((entry) => ({ path: entry.path ?? '', type: entry.type ?? '', size: entry.size ?? 0 })),
            };
        },
    };
}
/**
 * `gh_search` — search code, issues, pull requests, commits, or repositories.
 * @param runtime - plugin runtime.
 * @returns the tool definition.
 */
export function searchTool(runtime) {
    return {
        name: 'gh_search',
        description: 'Search GitHub: `code` across repositories, `issues`, `prs`, `commits`, or `repos`. '
            + 'Supports GitHub search qualifiers such as `repo:owner/name`, `is:open`, `author:name`, `language:ts`.',
        parameters: {
            type: 'object',
            additionalProperties: false,
            properties: {
                kind: { type: 'string', enum: ['code', 'issues', 'prs', 'commits', 'repos'], description: 'What to search. Defaults to `code`.' },
                query: { type: 'string', description: 'Search query, including any GitHub qualifiers.' },
                limit: { type: 'integer', description: 'Maximum results (default 20, max 100).' },
            },
            required: ['query'],
        },
        output: OUTPUT,
        timeoutMs: 60_000,
        async execute(args, exec) {
            const auth = await requireAuth(runtime, exec);
            if (!auth.ok)
                return auth.error;
            const query = requiredString(args, 'query');
            if (query === null)
                return err('bad-args', '`query` is required');
            const opts = { token: auth.auth.token, host: auth.auth.host, signal: exec.signal };
            const kind = optionalString(args, 'kind') ?? 'code';
            const limit = optionalInt(args, 'limit', 20, 100);
            if (kind === 'repos') {
                const items = await ghJson(['search', 'repos', query, '--limit', String(limit), '--json', 'fullName,description,stargazersCount,url,isPrivate'], opts);
                return { status: 'ok', kind, count: items.length, results: items.map((item) => ({ repo: item.fullName ?? '', description: item.description ?? '', stars: item.stargazersCount ?? 0, private: item.isPrivate === true, url: item.url ?? '' })) };
            }
            if (kind === 'code') {
                const items = await ghJson(['search', 'code', query, '--limit', String(limit), '--json', 'path,repository,url'], opts);
                return {
                    status: 'ok',
                    kind,
                    count: items.length,
                    results: items.map((item) => ({ repo: item.repository?.nameWithOwner ?? '', path: item.path ?? '', url: item.url ?? '' })),
                };
            }
            if (kind === 'commits') {
                const items = await ghJson(['search', 'commits', query, '--limit', String(limit), '--json', 'sha,repository,commit'], opts);
                return {
                    status: 'ok',
                    kind,
                    count: items.length,
                    results: items.map((item) => ({ repo: item.repository?.nameWithOwner ?? '', sha: item.sha ?? '', message: (item.commit?.message ?? '').split('\n')[0] ?? '', date: item.commit?.author?.date ?? '' })),
                };
            }
            const sub = kind === 'prs' ? 'prs' : 'issues';
            const items = await ghJson(['search', sub, query, '--limit', String(limit), '--json', 'number,title,state,repository,url,updatedAt'], opts);
            return {
                status: 'ok',
                kind,
                count: items.length,
                results: items.map((item) => ({ repo: item.repository?.nameWithOwner ?? '', number: item.number ?? 0, title: item.title ?? '', state: item.state ?? '', updatedAt: item.updatedAt ?? '', url: item.url ?? '' })),
            };
        },
    };
}
/**
 * `gh_commit` — read a commit, list history, or compare two refs.
 * @param runtime - plugin runtime.
 * @returns the tool definition.
 */
export function commitTool(runtime) {
    return {
        name: 'gh_commit',
        description: 'Read commits: `get` one commit with its changed files, `list` history (optionally for one path), or `compare` two refs. '
            + 'Creating commits is done with `gh_push_files`.',
        parameters: {
            type: 'object',
            additionalProperties: false,
            properties: {
                action: { type: 'string', enum: ['get', 'list', 'compare'], description: 'What to do. Defaults to `get`.' },
                repo: { type: 'string', description: 'Repository as `owner/repo` (defaults to the workspace remote).' },
                sha: { type: 'string', description: 'Commit SHA for `get`.' },
                ref: { type: 'string', description: 'Branch or SHA to list history from.' },
                path: { type: 'string', description: 'Restrict history to one path.' },
                base: { type: 'string', description: 'Base ref for `compare`.' },
                head: { type: 'string', description: 'Head ref for `compare`.' },
                limit: { type: 'integer', description: 'Maximum commits (default 20, max 100).' },
            },
        },
        output: OUTPUT,
        timeoutMs: 60_000,
        async execute(args, exec) {
            const auth = await requireAuth(runtime, exec);
            if (!auth.ok)
                return auth.error;
            const resolution = await resolveRepo(runtime, exec, args.repo);
            if (!resolution.ok)
                return resolution.error;
            const opts = { token: auth.auth.token, host: auth.auth.host, signal: exec.signal };
            const action = optionalString(args, 'action') ?? 'get';
            const limit = optionalInt(args, 'limit', 20, 100);
            if (action === 'compare') {
                const base = requiredString(args, 'base');
                const head = requiredString(args, 'head');
                if (base === null || head === null)
                    return err('bad-args', '`base` and `head` are required for `compare`');
                const data = await ghApi(`repos/${resolution.repo}/compare/${encodeURIComponent(base)}...${encodeURIComponent(head)}`, opts);
                return {
                    status: 'ok',
                    action,
                    repo: resolution.repo,
                    base,
                    head,
                    comparison: data.status ?? '',
                    aheadBy: data.ahead_by ?? 0,
                    behindBy: data.behind_by ?? 0,
                    totalCommits: data.total_commits ?? 0,
                    commits: (data.commits ?? []).slice(-limit).map((commit) => ({ sha: commit.sha ?? '', message: (commit.commit?.message ?? '').split('\n')[0] ?? '', author: commit.commit?.author?.name ?? '', date: commit.commit?.author?.date ?? '' })),
                    files: (data.files ?? []).slice(0, 100).map((file) => ({ path: file.filename ?? '', status: file.status ?? '', additions: file.additions ?? 0, deletions: file.deletions ?? 0 })),
                };
            }
            if (action === 'list') {
                const params = new URLSearchParams({ per_page: String(limit) });
                const path = optionalString(args, 'path');
                if (path !== undefined)
                    params.set('path', path);
                const ref = optionalString(args, 'ref');
                if (ref !== undefined)
                    params.set('sha', ref);
                const items = await ghApi(`repos/${resolution.repo}/commits?${params.toString()}`, opts);
                return {
                    status: 'ok',
                    action,
                    repo: resolution.repo,
                    count: items.length,
                    commits: items.map((item) => ({ sha: item.sha ?? '', message: (item.commit?.message ?? '').split('\n')[0] ?? '', author: item.commit?.author?.name ?? '', date: item.commit?.author?.date ?? '', url: item.html_url ?? '' })),
                };
            }
            const sha = requiredString(args, 'sha') ?? optionalString(args, 'ref');
            if (sha === null || sha === undefined)
                return err('bad-args', '`sha` is required for `get`');
            const data = await ghApi(`repos/${resolution.repo}/commits/${encodeURIComponent(sha)}`, opts);
            return {
                status: 'ok',
                action,
                repo: resolution.repo,
                sha: data.sha ?? sha,
                message: data.commit?.message ?? '',
                author: data.commit?.author?.name ?? '',
                date: data.commit?.author?.date ?? '',
                url: data.html_url ?? '',
                stats: data.stats ?? {},
                files: (data.files ?? []).slice(0, 100).map((file) => ({
                    path: file.filename ?? '',
                    status: file.status ?? '',
                    additions: file.additions ?? 0,
                    deletions: file.deletions ?? 0,
                    ...file.patch !== undefined ? { patch: cap(file.patch, runtime.config.maxDiffChars / 4) } : {},
                })),
            };
        },
    };
}
//# sourceMappingURL=repos.js.map