/** Commits, push, Actions, checks and a constrained REST reader. */
import { ghApi, ghFailure, isRepository, runGh, webBase } from '../gh.js';
import { pushBranch } from '../git.js';
import { OUTPUT, err, optionalString, pageFields, pagination, parameters, repoField, resolveRepo, requireAuth, } from './shared.js';
const text = { type: 'string' };
const bool = { type: 'boolean' };
const integer = { type: 'integer' };
const sha1 = /^[a-f0-9]{40}$/u;
function options(runtime, signal) {
    return { host: runtime.config.host, timeoutMs: runtime.config.commandTimeoutMs, signal };
}
export function pushFilesTool(runtime) {
    return {
        name: 'bgh_push_files',
        description: 'Commit 1–25 regular files to a remote branch, without cloning. Provide baseBranch to create a missing branch. Combined input up to 1 MB.',
        parameters: parameters({
            repo: repoField, branch: text, baseBranch: text, message: text,
            files: {
                type: 'array',
                items: parameters({
                    path: text, content: text, delete: bool, encoding: { type: 'string', enum: ['utf-8', 'base64'] },
                }, ['path']),
            },
        }, ['branch', 'message', 'files']),
        output: OUTPUT,
        timeoutMs: 120_000,
        async execute(args, exec) {
            const opts = options(runtime, exec.signal);
            const { repo, branch, previousHead, createBranch } = args;
            const prefix = 'repos/' + String(repo) + '/git/';
            const ref = 'heads/' + encodeURIComponent(String(branch));
            if (!createBranch) {
                const current = await ghApi(prefix + 'ref/' + ref, opts);
                if (current.object.sha !== previousHead)
                    return err('conflict', 'The branch changed after approval. Inspect the new head first.');
            }
            const commit = await ghApi(prefix + 'commits/' + String(previousHead), opts);
            const base = commit.tree?.sha;
            if (!sha1.test(base))
                return err('invalid-response', 'Cannot commit without the base tree.');
            const original = await ghApi(prefix + 'trees/' + base + '?recursive=1', opts);
            if (original.truncated)
                return err('tree-too-large', 'GitHub returned an incomplete tree. Use a local checkout instead.');
            const modes = new Map(original.tree.map(item => [item.path, item]));
            const files = args.files;
            for (const file of files) {
                const previous = modes.get(file.path);
                if (file.delete && !previous)
                    return err('not-found', 'Cannot delete a missing file.');
                if (previous && !['100644', '100755'].includes(previous.mode)) {
                    return err('invalid-path', 'Cannot replace a directory, symlink or submodule.');
                }
                let parent = '';
                for (const segment of file.path.split('/').slice(0, -1)) {
                    parent = parent ? parent + '/' + segment : segment;
                    const ancestor = modes.get(parent);
                    if (ancestor && ancestor.type !== 'tree')
                        return err('invalid-path', 'A parent path is not a directory.');
                }
            }
            // Use the tree API's inline content for UTF-8 changes. Only binary data needs a separate blob.
            const tree = [];
            for (const file of files) {
                const item = { path: file.path, type: 'blob', mode: modes.get(file.path)?.mode ?? '100644' };
                if (file.delete) {
                    tree.push({ ...item, sha: null });
                }
                else if (file.encoding === 'base64') {
                    const blob = await ghApi(prefix + 'blobs', {
                        ...opts, method: 'POST', body: { content: file.content, encoding: 'base64' },
                    });
                    if (!sha1.test(blob.sha))
                        return err('invalid-response', 'GitHub returned no blob id.');
                    tree.push({ ...item, sha: blob.sha });
                }
                else {
                    tree.push({ ...item, content: file.content });
                }
            }
            const updated = await ghApi(prefix + 'trees', { ...opts, method: 'POST', body: { base_tree: base, tree } });
            if (!sha1.test(updated.sha))
                return err('invalid-response', 'GitHub returned no tree id.');
            if (updated.sha === base)
                return err('unchanged', 'The proposed files already match the selected branch.');
            const created = await ghApi(prefix + 'commits', {
                ...opts, method: 'POST', body: { message: args.message, tree: updated.sha, parents: [previousHead] },
            });
            if (!sha1.test(created.sha))
                return err('invalid-response', 'GitHub returned no commit id.');
            // Publish only after every object exists. Never force a ref update.
            const published = await ghApi(prefix + (createBranch ? 'refs' : 'refs/' + ref), {
                ...opts, method: createBranch ? 'POST' : 'PATCH',
                body: createBranch ? { ref: 'refs/heads/' + String(branch), sha: created.sha } : { sha: created.sha, force: false },
            });
            if (published?.object?.sha !== created.sha) {
                return err('unknown-result', 'GitHub did not confirm the branch update.', 'Verify the branch before retrying.');
            }
            return {
                status: 'ok', repo, branch, commit: created.sha, previousHead,
                url: created.html_url ?? webBase(opts.host) + '/' + String(repo) + '/commit/' + created.sha,
                files: files.map(file => ({ path: file.path, action: file.delete ? 'deleted' : 'written' })),
            };
        },
    };
}
export function gitPushTool(runtime) {
    return {
        name: 'bgh_git_push',
        description: 'Push the local branch commit over HTTPS. Defaults to current branch and origin. Force uses an exact tracking lease. Keeps local Git settings unchanged.',
        parameters: parameters({ remote: text, branch: text, force: bool }),
        output: OUTPUT,
        timeoutMs: 180_000,
        async execute(args, exec) {
            const plan = args.plan;
            try {
                await pushBranch(plan, args.cwd, exec.signal, runtime.config.commandTimeoutMs * 2);
            }
            catch (error) {
                if (exec.signal.aborted)
                    throw error;
                const message = error instanceof Error && !('code' in error) ? error.message : 'Git could not complete the push.';
                return err('push-failed', message, 'Verify the remote head before retrying.');
            }
            return {
                status: 'ok', ...plan,
                url: webBase(plan.host) + '/' + plan.repo + '/commit/' + plan.sha,
            };
        },
    };
}
export function checksTool(runtime) {
    return {
        name: 'bgh_checks',
        description: 'Read CI checks for a PR number or statuses and check runs for a commit ref. Distinguishes reported failures from unavailable results.',
        parameters: parameters({ repo: repoField, number: integer, ref: text, ...pageFields }),
        output: OUTPUT,
        timeoutMs: 60_000,
        async execute(args, exec) {
            const number = args.number;
            const ref = optionalString(args, 'ref');
            if (!!number === !!ref)
                return err('bad-args', 'Specify either a pull request number or a commit ref.');
            const auth = await requireAuth(runtime, exec);
            if (!auth.ok)
                return auth.error;
            const resolution = await resolveRepo(runtime, exec, args.repo);
            if (!resolution.ok)
                return resolution.error;
            const { repo } = resolution;
            const opts = options(runtime, exec.signal);
            if (number) {
                const result = await runGh(['pr', 'checks', String(number), '-R', repo, '--json', 'name,state,bucket,link,workflow'], opts);
                let checks;
                if (!result.stdout.trim() && /no checks reported/iu.test(result.stderr)) {
                    checks = [];
                }
                else {
                    try {
                        checks = JSON.parse(result.stdout);
                    }
                    catch {
                        throw ghFailure(result);
                    }
                    // gh returns 1 for failing checks, 8 when pending, and also 1 for operational failures.
                    if (!Array.isArray(checks) || (result.code !== 0 && (![1, 8].includes(result.code) || !checks.length)))
                        throw ghFailure(result);
                }
                const counts = { total: checks.length, pass: 0, fail: 0, pending: 0, skipped: 0, neutral: 0 };
                for (const check of checks) {
                    const state = check.state?.toUpperCase();
                    if (state === 'NEUTRAL')
                        counts.neutral++;
                    else if (state === 'SKIPPED')
                        counts.skipped++;
                    else if (check.bucket === 'pass')
                        counts.pass++;
                    else if (check.bucket === 'fail' || check.bucket === 'cancel')
                        counts.fail++;
                    else if (check.bucket === 'skipping')
                        counts.skipped++;
                    else
                        counts.pending++;
                }
                const page = pagination(args);
                const rows = page.slice(checks);
                return { status: 'ok', repo, number, counts, ...page.meta(rows.length, counts.total), checks: rows };
            }
            const page = pagination(args);
            const prefix = 'repos/' + repo + '/commits/' + encodeURIComponent(ref) + '/';
            const runs = await ghApi(prefix + 'check-runs?' + page.query, opts);
            const statuses = await ghApi(prefix + 'status?' + page.query, opts);
            return {
                status: 'ok', repo, ref, page: page.page,
                ...page.page * page.limit < Math.max(runs.total_count, statuses.total_count) ? { nextPage: page.page + 1 } : {},
                checkRuns: runs.check_runs.map(run => ({ name: run.name, status: run.status, conclusion: run.conclusion, url: run.html_url })),
                statuses: statuses.statuses.map(status => ({ context: status.context, state: status.state, url: status.target_url })),
            };
        },
    };
}
function runSummary(run) {
    return {
        databaseId: run.id, status: run.status, conclusion: run.conclusion, workflowName: run.name,
        headBranch: run.head_branch, event: run.event, createdAt: run.created_at, url: run.html_url,
    };
}
export function workflowTool(runtime) {
    return {
        name: 'bgh_workflow',
        description: 'List workflows/runs, view a run, read logs (failedOnly selects failed steps), rerun or dispatch a workflow by filename/id and ref.',
        parameters: parameters({
            repo: repoField, action: { type: 'string', enum: ['list-workflows', 'list-runs', 'view-run', 'logs', 'rerun', 'dispatch'] },
            runId: integer, workflow: text, ref: text, branch: text, failedOnly: bool, ...pageFields,
        }),
        output: OUTPUT,
        timeoutMs: 120_000,
        async execute(args, exec) {
            const action = args.action ?? 'list-runs';
            const { runId, workflow, ref, failedOnly } = args;
            if (['view-run', 'logs', 'rerun'].includes(String(action)) && !runId)
                return err('bad-args', 'Specify a runId.');
            const auth = await requireAuth(runtime, exec);
            if (!auth.ok)
                return auth.error;
            const resolution = await resolveRepo(runtime, exec, args.repo);
            if (!resolution.ok)
                return resolution.error;
            const { repo } = resolution;
            const opts = options(runtime, exec.signal);
            const page = pagination(args);
            const prefix = 'repos/' + repo + '/actions/';
            const result = { status: 'ok', repo, action };
            if (action === 'list-workflows') {
                const data = await ghApi(prefix + 'workflows?' + page.query, opts);
                const workflows = data.workflows.map(({ id, name, state, path }) => ({ id, name, state, path }));
                return { ...result, ...page.meta(workflows.length, data.total_count), workflows };
            }
            if (action === 'list-runs') {
                const branch = args.branch ? '&branch=' + encodeURIComponent(String(args.branch)) : '';
                const data = await ghApi(prefix + 'runs?' + page.query + branch, opts);
                return { ...result, ...page.meta(data.workflow_runs.length, data.total_count), runs: data.workflow_runs.map(runSummary) };
            }
            if (action === 'view-run') {
                const run = await ghApi(prefix + 'runs/' + String(runId), opts);
                const jobs = await ghApi(prefix + 'runs/' + String(runId) + '/jobs?' + page.query, opts);
                return {
                    ...result, ...page.meta(jobs.jobs.length, jobs.total_count),
                    run: { ...runSummary(run), jobs: jobs.jobs.map(({ id, name, status, conclusion, html_url }) => ({ id, name, status, conclusion, url: html_url })) },
                };
            }
            if (action === 'logs') {
                const response = await runGh(['run', 'view', String(runId), '-R', repo, failedOnly ? '--log-failed' : '--log'], { ...opts, logTailChars: runtime.config.maxReadChars });
                if (response.code !== 0)
                    throw ghFailure(response);
                const size = Math.max(1, runtime.config.maxReadChars - 250);
                return { ...result, runId, truncated: !!response.truncated || response.stdout.length > size, log: response.stdout.slice(-size) };
            }
            if (action === 'rerun') {
                await ghApi(prefix + 'runs/' + String(runId) + (failedOnly ? '/rerun-failed-jobs' : '/rerun'), { ...opts, method: 'POST' });
                return { ...result, runId, failedOnly: !!failedOnly };
            }
            if (action === 'dispatch') {
                await ghApi(prefix + 'workflows/' + encodeURIComponent(String(workflow)) + '/dispatches', { ...opts, method: 'POST', body: { ref } });
                return { ...result, workflow, ref };
            }
            return err('bad-args', 'Unsupported workflow action.');
        },
    };
}
/** Restrict the fallback reader to a predictable, nonsensitive REST subset. */
function allowedEndpoint(path) {
    if (path === 'user' || path === 'rate_limit')
        return true;
    const [route, query, extra] = path.split('?');
    if (!route || extra !== undefined || !route.startsWith('repos/'))
        return false;
    const [, owner, name, ...parts] = route.split('/');
    if (!owner || !name || !isRepository(owner + '/' + name))
        return false;
    const tail = parts.join('/');
    if (tail && !/^(?:(?:releases|issues|pulls|milestones)(?:\/[1-9]\d*)?|releases\/latest|branches|tags|topics|contributors|languages|labels|assignees|commits|forks)$/u.test(tail))
        return false;
    const seen = new Set();
    for (const [key, value] of new URLSearchParams(query)) {
        if (seen.has(key))
            return false;
        seen.add(key);
        if (key === 'page' || key === 'per_page') {
            if (!/^[1-9]\d{0,5}$/u.test(value) || (key === 'per_page' && Number(value) > 100))
                return false;
        }
        else if (!['state', 'sort', 'direction', 'labels', 'since', 'assignee', 'milestone', 'base', 'head'].includes(key)) {
            return false;
        }
    }
    return true;
}
export function apiTool(runtime) {
    return {
        name: 'bgh_api',
        description: 'Read selected GET endpoints such as repos/owner/name/releases, milestones, branches or tags. Use page and per_page query parameters. No GraphQL or writes.',
        parameters: parameters({ path: text, method: { type: 'string', enum: ['GET'] } }, ['path']),
        output: OUTPUT,
        timeoutMs: 60_000,
        async execute(args, exec) {
            const path = args.path;
            if (!allowedEndpoint(path))
                return err('invalid-path', 'Use a supported relative GET endpoint, or a dedicated GitHub tool.');
            const auth = await requireAuth(runtime, exec);
            if (!auth.ok)
                return auth.error;
            const data = await ghApi(path, options(runtime, exec.signal));
            return {
                status: 'ok', path, method: 'GET',
                data: path === 'user' ? { login: data.login, name: data.name, html_url: data.html_url } : data,
            };
        },
    };
}
//# sourceMappingURL=write.js.map