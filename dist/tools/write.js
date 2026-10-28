/**
 * Write tools: API commits, git push, checks, workflows, and the raw API escape hatch.
 * @module dsh-gh/tools/write
 */
import { ghApi, ghJson, runGh } from '../gh.js';
import { isMutatingCall } from '../approval.js';
import { pushBranch, readWorkspace } from '../git.js';
import { OUTPUT, cap, err, optionalBool, optionalInt, optionalString, requiredString, resolveRepo, requireAuth, } from './shared.js';
/**
 * `gh_push_files` — commit one or more file changes to a branch without a local clone.
 *
 * This is the Git Data API path Codex uses for "push changes": blobs → tree →
 * commit → ref. It works on any repository the account can write to.
 * @param runtime - plugin runtime.
 * @returns the tool definition.
 */
export function pushFilesTool(runtime) {
    return {
        name: 'gh_push_files',
        description: 'Create a commit on a branch from file contents, without cloning the repository. '
            + 'Each entry creates/updates (`content`) or deletes (`delete: true`) one path. '
            + 'This is the way to publish changes to a repository you are not working in locally.',
        parameters: {
            type: 'object',
            additionalProperties: false,
            properties: {
                repo: { type: 'string', description: 'Repository as `owner/repo` (defaults to the workspace remote).' },
                branch: { type: 'string', description: 'Branch to commit to.' },
                message: { type: 'string', description: 'Commit message.' },
                files: {
                    type: 'array',
                    description: 'File operations.',
                    items: {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                            path: { type: 'string', description: 'Repository-relative path.' },
                            content: { type: 'string', description: 'New file content (UTF-8 unless `encoding` is base64).' },
                            encoding: { type: 'string', enum: ['utf-8', 'base64'], description: 'Content encoding. Defaults to utf-8.' },
                            delete: { type: 'boolean', description: 'Delete this path instead of writing it.' },
                        },
                        required: ['path'],
                    },
                },
                baseBranch: { type: 'string', description: 'When `branch` does not exist yet, create it from this branch.' },
            },
            required: ['branch', 'message', 'files'],
        },
        output: OUTPUT,
        timeoutMs: 120_000,
        async execute(args, exec) {
            const auth = await requireAuth(runtime, exec);
            if (!auth.ok)
                return auth.error;
            const resolution = await resolveRepo(runtime, exec, args.repo);
            if (!resolution.ok)
                return resolution.error;
            const branch = requiredString(args, 'branch');
            const message = requiredString(args, 'message');
            if (branch === null || message === null)
                return err('bad-args', '`branch` and `message` are required');
            const rawFiles = Array.isArray(args.files) ? args.files : [];
            const changes = [];
            for (const entry of rawFiles) {
                if (typeof entry !== 'object' || entry === null)
                    continue;
                const record = entry;
                const path = typeof record.path === 'string' ? record.path.trim() : '';
                if (path === '')
                    return err('bad-args', 'every file entry needs a non-empty `path`');
                const isDelete = record.delete === true;
                if (!isDelete && typeof record.content !== 'string')
                    return err('bad-args', `file "${path}" needs \`content\` or \`delete: true\``);
                changes.push({
                    path,
                    ...typeof record.content === 'string' ? { content: record.content } : {},
                    ...record.encoding === 'base64' ? { encoding: 'base64' } : {},
                    ...isDelete ? { delete: true } : {},
                });
            }
            if (changes.length === 0)
                return err('bad-args', '`files` must contain at least one entry');
            const opts = { token: auth.auth.token, host: auth.auth.host, signal: exec.signal };
            const repo = resolution.repo;
            // 1. Resolve the branch head (creating the branch when asked).
            let headSha;
            try {
                const ref = await ghApi(`repos/${repo}/git/ref/heads/${encodeURIComponent(branch)}`, opts);
                headSha = ref.object?.sha ?? '';
                if (headSha === '')
                    throw new Error('empty ref');
            }
            catch {
                const baseBranch = optionalString(args, 'baseBranch');
                if (baseBranch === undefined) {
                    return err('no-branch', `branch "${branch}" does not exist`, 'Pass `baseBranch` to create it from an existing branch.');
                }
                const base = await ghApi(`repos/${repo}/git/ref/heads/${encodeURIComponent(baseBranch)}`, opts);
                const baseSha = base.object?.sha ?? '';
                if (baseSha === '')
                    return err('no-branch', `base branch "${baseBranch}" was not found`);
                await ghApi(`repos/${repo}/git/refs`, { ...opts, method: 'POST', body: { ref: `refs/heads/${branch}`, sha: baseSha } });
                headSha = baseSha;
            }
            // 2. Base tree of the head commit.
            const headCommit = await ghApi(`repos/${repo}/git/commits/${headSha}`, opts);
            const baseTree = headCommit.tree?.sha ?? '';
            // 3. Blobs and tree entries.
            const tree = [];
            for (const change of changes) {
                if (change.delete === true) {
                    tree.push({ path: change.path, mode: '100644', type: 'blob', sha: null });
                    continue;
                }
                const blob = await ghApi(`repos/${repo}/git/blobs`, {
                    ...opts,
                    method: 'POST',
                    body: { content: change.content ?? '', encoding: change.encoding ?? 'utf-8' },
                });
                tree.push({ path: change.path, mode: '100644', type: 'blob', sha: blob.sha ?? '' });
            }
            // 4. Tree, commit, ref update.
            const createdTree = await ghApi(`repos/${repo}/git/trees`, {
                ...opts,
                method: 'POST',
                body: { base_tree: baseTree, tree },
            });
            const createdCommit = await ghApi(`repos/${repo}/git/commits`, {
                ...opts,
                method: 'POST',
                body: { message, tree: createdTree.sha ?? '', parents: [headSha] },
            });
            await ghApi(`repos/${repo}/git/refs/heads/${encodeURIComponent(branch)}`, {
                ...opts,
                method: 'PATCH',
                body: { sha: createdCommit.sha ?? '', force: false },
            });
            return {
                status: 'ok',
                repo,
                branch,
                commit: createdCommit.sha ?? '',
                url: createdCommit.html_url ?? '',
                files: changes.map((change) => ({ path: change.path, action: change.delete === true ? 'deleted' : 'written' })),
                previousHead: headSha,
            };
        },
    };
}
/**
 * `gh_git_push` — push the workspace branch with the connected credential.
 * @param runtime - plugin runtime.
 * @returns the tool definition.
 */
export function gitPushTool(runtime) {
    return {
        name: 'gh_git_push',
        description: 'Push the current workspace branch to its git remote using the connected GitHub credential. '
            + 'The token is passed to git through the environment, never on the command line. '
            + 'Use `gh_push_files` when the repository is not checked out locally.',
        parameters: {
            type: 'object',
            additionalProperties: false,
            properties: {
                remote: { type: 'string', description: 'Remote name. Defaults to `origin`.' },
                branch: { type: 'string', description: 'Branch to push. Defaults to the current branch.' },
                force: { type: 'boolean', description: 'Force push with lease. Refused unless true.' },
            },
        },
        output: OUTPUT,
        timeoutMs: 180_000,
        async execute(args, exec) {
            const auth = await requireAuth(runtime, exec);
            if (!auth.ok)
                return auth.error;
            const cwd = await runtime.workspaceDir(exec);
            const workspace = await readWorkspace(cwd, exec.signal);
            if (workspace.remoteUrl === null) {
                return err('no-remote', `the workspace at ${cwd} has no git remote`, 'Add a remote or use `gh_push_files`.');
            }
            if (workspace.repo === null) {
                return err('no-repo', 'the workspace remote is not a GitHub repository', 'Use `gh_push_files` with an explicit `repo`.');
            }
            const result = await pushBranch({
                cwd,
                remote: optionalString(args, 'remote') ?? 'origin',
                branch: optionalString(args, 'branch'),
                token: auth.auth.token,
                force: optionalBool(args, 'force'),
                signal: exec.signal,
                timeoutMs: runtime.config.commandTimeoutMs * 2,
            });
            if (!result.ok) {
                return err('push-failed', `git push failed (exit ${result.code})`, cap(`${result.stderr}\n${result.stdout}`.trim(), 4_000));
            }
            return {
                status: 'ok',
                repo: workspace.repo,
                remote: result.remote,
                branch: result.branch,
                output: cap(`${result.stdout}\n${result.stderr}`.trim(), 4_000),
            };
        },
    };
}
/**
 * `gh_checks` — read CI status for a pull request or a ref.
 * @param runtime - plugin runtime.
 * @returns the tool definition.
 */
export function checksTool(runtime) {
    return {
        name: 'gh_checks',
        description: 'Read CI checks: for a pull request (`number`) or a commit ref (`ref`). '
            + 'Returns each check name, state, and link, plus a pass/fail/pending summary.',
        parameters: {
            type: 'object',
            additionalProperties: false,
            properties: {
                repo: { type: 'string', description: 'Repository as `owner/repo` (defaults to the workspace remote).' },
                number: { type: 'integer', description: 'Pull request number.' },
                ref: { type: 'string', description: 'Commit SHA or branch when no PR number is given.' },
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
            const number = optionalInt(args, 'number', 0, 1_000_000);
            if (number > 0) {
                const result = await runGh(['pr', 'checks', String(number), '-R', resolution.repo, '--json', 'name,state,bucket,link,workflow,description'], opts);
                let checks = [];
                try {
                    checks = JSON.parse(result.stdout);
                }
                catch {
                    checks = [];
                }
                return { status: 'ok', repo: resolution.repo, number, checks, exitCode: result.code };
            }
            const ref = optionalString(args, 'ref');
            if (ref === undefined)
                return err('bad-args', 'pass `number` for a pull request or `ref` for a commit');
            const runs = await ghApi(`repos/${resolution.repo}/commits/${encodeURIComponent(ref)}/check-runs`, opts);
            const statuses = await ghApi(`repos/${resolution.repo}/commits/${encodeURIComponent(ref)}/status`, opts).catch(() => ({ statuses: [] }));
            return {
                status: 'ok',
                repo: resolution.repo,
                ref,
                checkRuns: (runs.check_runs ?? []).map((run) => ({ name: run.name ?? '', status: run.status ?? '', conclusion: run.conclusion ?? '', url: run.html_url ?? '' })),
                statuses: (statuses.statuses ?? []).map((status) => ({ context: status.context ?? '', state: status.state ?? '', url: status.target_url ?? '' })),
            };
        },
    };
}
/**
 * `gh_workflow` — inspect or trigger GitHub Actions.
 * @param runtime - plugin runtime.
 * @returns the tool definition.
 */
export function workflowTool(runtime) {
    return {
        name: 'gh_workflow',
        description: 'Work with GitHub Actions: list workflows, list/view runs, read logs, rerun a run (optionally only failed jobs), '
            + 'or trigger a workflow_dispatch run.',
        parameters: {
            type: 'object',
            additionalProperties: false,
            properties: {
                repo: { type: 'string', description: 'Repository as `owner/repo` (defaults to the workspace remote).' },
                action: { type: 'string', enum: ['list-workflows', 'list-runs', 'view-run', 'logs', 'rerun', 'dispatch'], description: 'What to do.' },
                runId: { type: 'integer', description: 'Workflow run id for view-run, logs, rerun.' },
                workflow: { type: 'string', description: 'Workflow name or file for dispatch.' },
                ref: { type: 'string', description: 'Git ref for dispatch.' },
                branch: { type: 'string', description: 'Filter runs by branch.' },
                limit: { type: 'integer', description: 'Maximum runs (default 10, max 50).' },
                failedOnly: { type: 'boolean', description: 'For rerun: only failed jobs.' },
            },
        },
        output: OUTPUT,
        timeoutMs: 120_000,
        async execute(args, exec) {
            const action = optionalString(args, 'action') ?? 'list-runs';
            if (runtime.config.readOnly && isMutatingCall('gh_workflow', { action })) {
                return err('read-only', `GitHub Actions action "${action}" changes repository state and this deployment is read-only`, 'An administrator can enable writes by setting `readOnly: false` in the plugin configuration.');
            }
            const auth = await requireAuth(runtime, exec);
            if (!auth.ok)
                return auth.error;
            const resolution = await resolveRepo(runtime, exec, args.repo);
            if (!resolution.ok)
                return resolution.error;
            const opts = { token: auth.auth.token, host: auth.auth.host, signal: exec.signal };
            const repo = resolution.repo;
            if (action === 'list-workflows') {
                const workflows = await ghJson(['workflow', 'list', '-R', repo, '--json', 'name,state,id,path'], opts);
                return { status: 'ok', repo, action, workflows };
            }
            if (action === 'view-run' || action === 'logs' || action === 'rerun') {
                const runId = optionalInt(args, 'runId', 0, Number.MAX_SAFE_INTEGER);
                if (runId <= 0)
                    return err('bad-args', '`runId` is required');
                if (action === 'rerun') {
                    const cmd = ['run', 'rerun', String(runId), '-R', repo];
                    if (optionalBool(args, 'failedOnly'))
                        cmd.push('--failed');
                    const result = await runGh(cmd, opts);
                    if (result.code !== 0)
                        return err('rerun-failed', result.stderr.trim() || 'gh run rerun failed');
                    return { status: 'ok', repo, action, runId };
                }
                if (action === 'logs') {
                    const result = await runGh(['run', 'view', String(runId), '-R', repo, '--log'], opts);
                    return { status: 'ok', repo, action, runId, log: cap(result.stdout, runtime.config.maxReadChars) };
                }
                const run = await ghJson(['run', 'view', String(runId), '-R', repo, '--json', 'databaseId,status,conclusion,workflowName,headBranch,event,createdAt,updatedAt,url,jobs'], opts);
                return { status: 'ok', repo, action, run };
            }
            if (action === 'dispatch') {
                const workflow = requiredString(args, 'workflow');
                const ref = requiredString(args, 'ref');
                if (workflow === null || ref === null)
                    return err('bad-args', '`workflow` and `ref` are required for dispatch');
                const result = await runGh(['workflow', 'run', workflow, '-R', repo, '--ref', ref], opts);
                if (result.code !== 0)
                    return err('dispatch-failed', result.stderr.trim() || 'gh workflow run failed');
                return { status: 'ok', repo, action, workflow, ref };
            }
            const limit = optionalInt(args, 'limit', 10, 50);
            const cmd = ['run', 'list', '-R', repo, '--limit', String(limit), '--json', 'databaseId,status,conclusion,workflowName,headBranch,event,createdAt,url'];
            const branch = optionalString(args, 'branch');
            if (branch !== undefined)
                cmd.push('--branch', branch);
            const runs = await ghJson(cmd, opts);
            return { status: 'ok', repo, action: 'list-runs', count: runs.length, runs };
        },
    };
}
/**
 * `gh_api` — call any GitHub REST endpoint through `gh`.
 * @param runtime - plugin runtime.
 * @returns the tool definition.
 */
export function apiTool(runtime) {
    return {
        name: 'gh_api',
        description: 'Call any GitHub REST endpoint through `gh api` when no dedicated tool covers it. '
            + 'Use a path relative to the API root, for example `repos/owner/name/releases`. Non-GET methods require approval.',
        parameters: {
            type: 'object',
            additionalProperties: false,
            properties: {
                path: { type: 'string', description: 'Endpoint path, for example `repos/owner/name/pulls`. Query strings allowed.' },
                method: { type: 'string', enum: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'], description: 'HTTP method. Defaults to GET.' },
                body: { type: 'object', additionalProperties: true, description: 'JSON request body for writes.' },
                paginate: { type: 'boolean', description: 'Follow pagination and flatten array pages.' },
            },
            required: ['path'],
        },
        output: OUTPUT,
        timeoutMs: 120_000,
        async execute(args, exec) {
            const method = (optionalString(args, 'method') ?? 'GET').toUpperCase();
            if (runtime.config.readOnly && isMutatingCall('gh_api', { method })) {
                return err('read-only', `GitHub API ${method} changes state and this deployment is read-only`, 'An administrator can enable writes by setting `readOnly: false` in the plugin configuration.');
            }
            const auth = await requireAuth(runtime, exec);
            if (!auth.ok)
                return auth.error;
            const path = requiredString(args, 'path');
            if (path === null)
                return err('bad-args', '`path` is required');
            if (path.startsWith('/') || path.includes('..'))
                return err('bad-args', 'pass a path relative to the API root, without a leading slash or `..`');
            const body = typeof args.body === 'object' && args.body !== null ? args.body : undefined;
            const data = await ghApi(path, {
                token: auth.auth.token,
                host: auth.auth.host,
                signal: exec.signal,
                method: method,
                ...body !== undefined ? { body } : {},
                ...optionalBool(args, 'paginate') ? { paginate: true } : {},
            });
            return { status: 'ok', path, method, data };
        },
    };
}
//# sourceMappingURL=write.js.map