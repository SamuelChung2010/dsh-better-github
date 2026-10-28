/**
 * Pull-request and issue tools.
 * @module dsh-github/tools/pulls
 */
import { ghApi, ghGraphql, ghJson, runGh } from '../gh.js';
import { readWorkspace } from '../git.js';
import { OUTPUT, cap, err, optionalBool, optionalInt, optionalString, requiredString, resolveRepo, requireAuth, } from './shared.js';
const PR_FIELDS = [
    'number', 'title', 'state', 'isDraft', 'author', 'baseRefName', 'headRefName', 'headRefOid',
    'mergeable', 'mergeStateStatus', 'reviewDecision', 'additions', 'deletions', 'changedFiles',
    'url', 'body', 'createdAt', 'updatedAt', 'labels', 'assignees', 'reviewRequests',
    'statusCheckRollup', 'autoMergeRequest',
].join(',');
/** Normalize a PR snapshot for the model. */
function snapshot(pr) {
    const rollup = pr.statusCheckRollup ?? [];
    const counts = { total: rollup.length, success: 0, failure: 0, pending: 0 };
    for (const check of rollup) {
        const state = (check.conclusion ?? check.state ?? check.status ?? '').toUpperCase();
        if (state === 'SUCCESS' || state === 'PASS' || state === 'COMPLETED')
            counts.success += 1;
        else if (state === 'FAILURE' || state === 'FAIL' || state === 'ERROR' || state === 'CANCELLED' || state === 'TIMED_OUT')
            counts.failure += 1;
        else
            counts.pending += 1;
    }
    return {
        number: pr.number ?? 0,
        title: pr.title ?? '',
        state: pr.state ?? '',
        draft: pr.isDraft === true,
        author: pr.author?.login ?? '',
        base: pr.baseRefName ?? '',
        head: pr.headRefName ?? '',
        headSha: pr.headRefOid ?? '',
        mergeable: pr.mergeable ?? '',
        mergeState: pr.mergeStateStatus ?? '',
        reviewDecision: pr.reviewDecision ?? '',
        additions: pr.additions ?? 0,
        deletions: pr.deletions ?? 0,
        changedFiles: pr.changedFiles ?? 0,
        url: pr.url ?? '',
        body: cap(pr.body ?? '', 8_000),
        createdAt: pr.createdAt ?? '',
        updatedAt: pr.updatedAt ?? '',
        labels: (pr.labels ?? []).map((label) => label.name ?? '').filter(Boolean),
        assignees: (pr.assignees ?? []).map((user) => user.login ?? '').filter(Boolean),
        reviewers: (pr.reviewRequests ?? []).map((user) => user.login ?? user.name ?? '').filter(Boolean),
        checks: counts,
        autoMerge: pr.autoMergeRequest ?? undefined,
    };
}
/** Read one PR snapshot. */
async function readPr(repo, number, opts) {
    return ghJson(['pr', 'view', String(number), '-R', repo, '--json', PR_FIELDS], opts);
}
/** The default branch of a repository. */
async function defaultBranch(repo, opts) {
    const data = await ghApi(`repos/${repo}`, opts);
    return data.default_branch ?? 'main';
}
/**
 * `gh_pr` — read a pull request with its files, diff, checks, reviews, and review threads.
 * @param runtime - plugin runtime.
 * @returns the tool definition.
 */
export function prTool(runtime) {
    return {
        name: 'gh_pr',
        description: 'Read a pull request: metadata, changed files, unified diff, CI checks, reviews, review threads, and comments. '
            + 'Select sections with `include` to keep the result small.',
        parameters: {
            type: 'object',
            additionalProperties: false,
            properties: {
                repo: { type: 'string', description: 'Repository as `owner/repo` (defaults to the workspace remote).' },
                number: { type: 'integer', description: 'Pull request number.' },
                include: {
                    type: 'array',
                    description: 'Sections to include. Defaults to metadata, files, checks, reviews.',
                    items: { type: 'string', enum: ['metadata', 'files', 'diff', 'checks', 'reviews', 'threads', 'comments'] },
                },
            },
            required: ['number'],
        },
        output: OUTPUT,
        timeoutMs: 90_000,
        async execute(args, exec) {
            const auth = await requireAuth(runtime, exec);
            if (!auth.ok)
                return auth.error;
            const resolution = await resolveRepo(runtime, exec, args.repo);
            if (!resolution.ok)
                return resolution.error;
            const number = optionalInt(args, 'number', 0, 1_000_000);
            if (number <= 0)
                return err('bad-args', '`number` is required');
            const opts = { token: auth.auth.token, host: auth.auth.host, signal: exec.signal };
            const requested = Array.isArray(args.include) ? args.include.filter((item) => typeof item === 'string') : [];
            const include = new Set(requested.length > 0 ? requested : ['metadata', 'files', 'checks', 'reviews']);
            const pr = await readPr(resolution.repo, number, opts);
            const result = { status: 'ok', repo: resolution.repo, pullRequest: snapshot(pr) };
            if (include.has('files')) {
                const files = await ghApi(`repos/${resolution.repo}/pulls/${number}/files?per_page=100`, opts).catch(() => []);
                result.files = files.map((file) => ({
                    path: file.filename ?? '',
                    status: file.status ?? '',
                    additions: file.additions ?? 0,
                    deletions: file.deletions ?? 0,
                    ...file.patch !== undefined ? { patch: cap(file.patch, runtime.config.maxDiffChars / 8) } : {},
                }));
            }
            if (include.has('diff')) {
                const diff = await runGh(['pr', 'diff', String(number), '-R', resolution.repo], opts);
                result.diff = cap(diff.stdout, runtime.config.maxDiffChars);
                result.diffTruncated = diff.stdout.length > runtime.config.maxDiffChars;
            }
            if (include.has('checks')) {
                const checks = await runGh(['pr', 'checks', String(number), '-R', resolution.repo, '--json', 'name,state,bucket,link,workflow'], opts);
                try {
                    result.checks = JSON.parse(checks.stdout);
                }
                catch {
                    result.checks = [];
                }
            }
            if (include.has('reviews')) {
                const reviews = await ghApi(`repos/${resolution.repo}/pulls/${number}/reviews?per_page=100`, opts).catch(() => []);
                result.reviews = reviews.map((review) => ({
                    id: review.id ?? 0,
                    author: review.user?.login ?? '',
                    state: review.state ?? '',
                    body: cap(review.body ?? '', 4_000),
                    submittedAt: review.submitted_at ?? '',
                }));
            }
            if (include.has('threads')) {
                const threads = await ghGraphql('query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){reviewThreads(first:100){nodes{id isResolved isOutdated path line comments(first:20){nodes{author{login} body}}}}}}}', { owner: resolution.repo.split('/')[0] ?? '', name: resolution.repo.split('/')[1] ?? '', number }, opts).catch(() => null);
                const nodes = threads?.repository?.pullRequest?.reviewThreads?.nodes ?? [];
                result.threads = nodes.map((thread) => ({
                    id: thread.id ?? '',
                    resolved: thread.isResolved === true,
                    outdated: thread.isOutdated === true,
                    path: thread.path ?? '',
                    line: thread.line ?? 0,
                    comments: (thread.comments?.nodes ?? []).map((comment) => ({ author: comment.author?.login ?? '', body: cap(comment.body ?? '', 2_000) })),
                }));
            }
            if (include.has('comments')) {
                const comments = await ghApi(`repos/${resolution.repo}/issues/${number}/comments?per_page=100`, opts).catch(() => []);
                result.comments = comments.map((comment) => ({ id: comment.id ?? 0, author: comment.user?.login ?? '', body: cap(comment.body ?? '', 4_000), createdAt: comment.created_at ?? '' }));
            }
            return result;
        },
    };
}
/**
 * `gh_pr_create` — open a pull request.
 * @param runtime - plugin runtime.
 * @returns the tool definition.
 */
export function prCreateTool(runtime) {
    return {
        name: 'gh_pr_create',
        description: 'Open a pull request. The head branch must already exist on the remote — commit and push first (or use `gh_push_files`). '
            + 'Returns the PR number and URL.',
        parameters: {
            type: 'object',
            additionalProperties: false,
            properties: {
                repo: { type: 'string', description: 'Repository as `owner/repo` (defaults to the workspace remote).' },
                title: { type: 'string', description: 'Pull request title.' },
                body: { type: 'string', description: 'Pull request description (Markdown).' },
                base: { type: 'string', description: 'Target branch. Defaults to the repository default branch.' },
                head: { type: 'string', description: 'Source branch. Defaults to the current workspace branch.' },
                draft: { type: 'boolean', description: 'Open as a draft.' },
            },
            required: ['title'],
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
            const title = requiredString(args, 'title');
            if (title === null)
                return err('bad-args', '`title` is required');
            const opts = { token: auth.auth.token, host: auth.auth.host, signal: exec.signal };
            let head = optionalString(args, 'head');
            if (head === undefined) {
                const workspace = await readWorkspace(await runtime.workspaceDir(exec), exec.signal);
                if (workspace.repo === resolution.repo && workspace.branch !== null)
                    head = workspace.branch;
            }
            if (head === undefined)
                return err('no-head', 'no head branch was given and the workspace is not on a branch of this repository', 'Pass `head`, or push a branch first.');
            const base = optionalString(args, 'base') ?? await defaultBranch(resolution.repo, opts);
            const created = await ghApi(`repos/${resolution.repo}/pulls`, { ...opts, method: 'POST', body: { title, head, base, draft: optionalBool(args, 'draft'), ...optionalString(args, 'body') !== undefined ? { body: optionalString(args, 'body') } : {} } });
            return {
                status: 'ok',
                repo: resolution.repo,
                number: created.number ?? 0,
                url: created.html_url ?? '',
                state: created.state ?? 'open',
                draft: created.draft === true,
                base: created.base?.ref ?? base,
                head: created.head?.ref ?? head,
            };
        },
    };
}
/**
 * `gh_pr_update` — edit a pull request, toggle draft state, or change reviewers and labels.
 * @param runtime - plugin runtime.
 * @returns the tool definition.
 */
export function prUpdateTool(runtime) {
    return {
        name: 'gh_pr_update',
        description: 'Update a pull request: title, body, base branch, open/closed state, draft state, requested reviewers, or labels.',
        parameters: {
            type: 'object',
            additionalProperties: false,
            properties: {
                repo: { type: 'string', description: 'Repository as `owner/repo` (defaults to the workspace remote).' },
                number: { type: 'integer', description: 'Pull request number.' },
                title: { type: 'string', description: 'New title.' },
                body: { type: 'string', description: 'New description.' },
                base: { type: 'string', description: 'New target branch.' },
                state: { type: 'string', enum: ['open', 'closed'], description: 'New state.' },
                draft: { type: 'boolean', description: 'true converts to draft, false marks ready for review.' },
                reviewers: { type: 'array', items: { type: 'string' }, description: 'Reviewers to request.' },
                labels: { type: 'array', items: { type: 'string' }, description: 'Labels to add.' },
            },
            required: ['number'],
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
            const number = optionalInt(args, 'number', 0, 1_000_000);
            if (number <= 0)
                return err('bad-args', '`number` is required');
            const opts = { token: auth.auth.token, host: auth.auth.host, signal: exec.signal };
            const patch = {};
            const title = optionalString(args, 'title');
            if (title !== undefined)
                patch.title = title;
            const body = optionalString(args, 'body');
            if (body !== undefined)
                patch.body = body;
            const base = optionalString(args, 'base');
            if (base !== undefined)
                patch.base = base;
            const state = optionalString(args, 'state');
            if (state !== undefined)
                patch.state = state;
            if (Object.keys(patch).length > 0) {
                await ghApi(`repos/${resolution.repo}/pulls/${number}`, { ...opts, method: 'PATCH', body: patch });
            }
            if (typeof args.draft === 'boolean') {
                const pr = await readPr(resolution.repo, number, opts);
                const nodeId = await ghApi(`repos/${resolution.repo}/pulls/${number}`, opts);
                if (typeof nodeId.node_id === 'string' && nodeId.node_id !== '') {
                    const mutation = args.draft
                        ? 'mutation($id:ID!){convertPullRequestToDraft(input:{pullRequestId:$id}){pullRequest{isDraft}}}'
                        : 'mutation($id:ID!){markPullRequestReadyForReview(input:{pullRequestId:$id}){pullRequest{isDraft}}}';
                    await ghGraphql(mutation, { id: nodeId.node_id }, opts);
                }
                else if (pr.number === undefined) {
                    return err('not-found', `pull request #${number} was not found`);
                }
            }
            const reviewers = Array.isArray(args.reviewers) ? args.reviewers.filter((item) => typeof item === 'string') : [];
            if (reviewers.length > 0) {
                await ghApi(`repos/${resolution.repo}/pulls/${number}/requested_reviewers`, { ...opts, method: 'POST', body: { reviewers } });
            }
            const labels = Array.isArray(args.labels) ? args.labels.filter((item) => typeof item === 'string') : [];
            if (labels.length > 0) {
                await ghApi(`repos/${resolution.repo}/issues/${number}/labels`, { ...opts, method: 'POST', body: { labels } });
            }
            const updated = await readPr(resolution.repo, number, opts);
            return { status: 'ok', repo: resolution.repo, pullRequest: snapshot(updated) };
        },
    };
}
/**
 * `gh_pr_review` — submit a review or resolve/unresolve a review thread.
 * @param runtime - plugin runtime.
 * @returns the tool definition.
 */
export function prReviewTool(runtime) {
    return {
        name: 'gh_pr_review',
        description: 'Submit a pull request review (`approve`, `comment`, `request-changes`) with an optional body, '
            + 'or resolve/unresolve one review thread by id.',
        parameters: {
            type: 'object',
            additionalProperties: false,
            properties: {
                repo: { type: 'string', description: 'Repository as `owner/repo` (defaults to the workspace remote).' },
                number: { type: 'integer', description: 'Pull request number.' },
                action: { type: 'string', enum: ['approve', 'comment', 'request-changes', 'resolve-thread', 'unresolve-thread'], description: 'What to do.' },
                body: { type: 'string', description: 'Review body (required for comment and request-changes).' },
                threadId: { type: 'string', description: 'Review thread id for resolve/unresolve.' },
            },
            required: ['number', 'action'],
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
            const number = optionalInt(args, 'number', 0, 1_000_000);
            const action = requiredString(args, 'action');
            if (number <= 0 || action === null)
                return err('bad-args', '`number` and `action` are required');
            const opts = { token: auth.auth.token, host: auth.auth.host, signal: exec.signal };
            if (action === 'resolve-thread' || action === 'unresolve-thread') {
                const threadId = requiredString(args, 'threadId');
                if (threadId === null)
                    return err('bad-args', '`threadId` is required for thread actions');
                const mutation = action === 'resolve-thread'
                    ? 'mutation($id:ID!){resolveReviewThread(input:{threadId:$id}){thread{isResolved}}}'
                    : 'mutation($id:ID!){unresolveReviewThread(input:{threadId:$id}){thread{isResolved}}}';
                await ghGraphql(mutation, { id: threadId }, opts);
                return { status: 'ok', repo: resolution.repo, number, action, threadId, resolved: action === 'resolve-thread' };
            }
            const body = optionalString(args, 'body') ?? '';
            if (action !== 'approve' && body === '')
                return err('bad-args', `a review body is required for "${action}"`);
            const event = action === 'approve' ? 'APPROVE' : action === 'request-changes' ? 'REQUEST_CHANGES' : 'COMMENT';
            const review = await ghApi(`repos/${resolution.repo}/pulls/${number}/reviews`, { ...opts, method: 'POST', body: { event, ...body !== '' ? { body } : {} } });
            return { status: 'ok', repo: resolution.repo, number, action, reviewId: review.id ?? 0, state: review.state ?? event, url: review.html_url ?? '' };
        },
    };
}
/**
 * `gh_pr_comment` — add a conversation comment to a pull request.
 * @param runtime - plugin runtime.
 * @returns the tool definition.
 */
export function prCommentTool(runtime) {
    return {
        name: 'gh_pr_comment',
        description: 'Add a comment to a pull request conversation (not an inline review comment).',
        parameters: {
            type: 'object',
            additionalProperties: false,
            properties: {
                repo: { type: 'string', description: 'Repository as `owner/repo` (defaults to the workspace remote).' },
                number: { type: 'integer', description: 'Pull request number.' },
                body: { type: 'string', description: 'Comment body (Markdown).' },
            },
            required: ['number', 'body'],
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
            const number = optionalInt(args, 'number', 0, 1_000_000);
            const body = requiredString(args, 'body');
            if (number <= 0 || body === null)
                return err('bad-args', '`number` and `body` are required');
            const comment = await ghApi(`repos/${resolution.repo}/issues/${number}/comments`, { token: auth.auth.token, host: auth.auth.host, signal: exec.signal, method: 'POST', body: { body } });
            return { status: 'ok', repo: resolution.repo, number, commentId: comment.id ?? 0, url: comment.html_url ?? '' };
        },
    };
}
/**
 * `gh_pr_merge` — merge a pull request.
 * @param runtime - plugin runtime.
 * @returns the tool definition.
 */
export function prMergeTool(runtime) {
    return {
        name: 'gh_pr_merge',
        description: 'Merge a pull request with `merge`, `squash`, or `rebase`. Optionally delete the head branch afterwards.',
        parameters: {
            type: 'object',
            additionalProperties: false,
            properties: {
                repo: { type: 'string', description: 'Repository as `owner/repo` (defaults to the workspace remote).' },
                number: { type: 'integer', description: 'Pull request number.' },
                method: { type: 'string', enum: ['merge', 'squash', 'rebase'], description: 'Merge method. Defaults to `squash`.' },
                deleteBranch: { type: 'boolean', description: 'Delete the head branch after merging.' },
            },
            required: ['number'],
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
            const number = optionalInt(args, 'number', 0, 1_000_000);
            if (number <= 0)
                return err('bad-args', '`number` is required');
            const opts = { token: auth.auth.token, host: auth.auth.host, signal: exec.signal };
            const method = optionalString(args, 'method') ?? 'squash';
            const pr = await readPr(resolution.repo, number, opts);
            const result = await ghApi(`repos/${resolution.repo}/pulls/${number}/merge`, { ...opts, method: 'PUT', body: { merge_method: method } });
            let branchDeleted = false;
            if (optionalBool(args, 'deleteBranch') && pr.headRefName !== undefined && pr.headRefName !== '') {
                branchDeleted = await ghApi(`repos/${resolution.repo}/git/refs/heads/${encodeURIComponent(pr.headRefName)}`, { ...opts, method: 'DELETE' })
                    .then(() => true)
                    .catch(() => false);
            }
            return {
                status: 'ok',
                repo: resolution.repo,
                number,
                merged: result.merged === true,
                method,
                sha: result.sha ?? '',
                message: result.message ?? '',
                branchDeleted,
            };
        },
    };
}
/**
 * `gh_issue` — read an issue with its comments.
 * @param runtime - plugin runtime.
 * @returns the tool definition.
 */
export function issueTool(runtime) {
    return {
        name: 'gh_issue',
        description: 'Read an issue: title, body, state, labels, assignees, and comments.',
        parameters: {
            type: 'object',
            additionalProperties: false,
            properties: {
                repo: { type: 'string', description: 'Repository as `owner/repo` (defaults to the workspace remote).' },
                number: { type: 'integer', description: 'Issue number.' },
            },
            required: ['number'],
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
            const number = optionalInt(args, 'number', 0, 1_000_000);
            if (number <= 0)
                return err('bad-args', '`number` is required');
            const opts = { token: auth.auth.token, host: auth.auth.host, signal: exec.signal };
            const issue = await ghApi(`repos/${resolution.repo}/issues/${number}`, opts);
            const comments = await ghApi(`repos/${resolution.repo}/issues/${number}/comments?per_page=100`, opts).catch(() => []);
            return {
                status: 'ok',
                repo: resolution.repo,
                issue: {
                    number: issue.number ?? number,
                    title: issue.title ?? '',
                    state: issue.state ?? '',
                    author: issue.user?.login ?? '',
                    body: cap(issue.body ?? '', runtime.config.maxReadChars),
                    labels: (issue.labels ?? []).map((label) => label.name ?? '').filter(Boolean),
                    assignees: (issue.assignees ?? []).map((user) => user.login ?? '').filter(Boolean),
                    url: issue.html_url ?? '',
                    createdAt: issue.created_at ?? '',
                    updatedAt: issue.updated_at ?? '',
                    commentCount: issue.comments ?? comments.length,
                },
                comments: comments.map((comment) => ({ id: comment.id ?? 0, author: comment.user?.login ?? '', body: cap(comment.body ?? '', 4_000), createdAt: comment.created_at ?? '' })),
            };
        },
    };
}
/**
 * `gh_issue_create` — open an issue.
 * @param runtime - plugin runtime.
 * @returns the tool definition.
 */
export function issueCreateTool(runtime) {
    return {
        name: 'gh_issue_create',
        description: 'Open a GitHub issue with a title, optional Markdown body, labels, and assignees.',
        parameters: {
            type: 'object',
            additionalProperties: false,
            properties: {
                repo: { type: 'string', description: 'Repository as `owner/repo` (defaults to the workspace remote).' },
                title: { type: 'string', description: 'Issue title.' },
                body: { type: 'string', description: 'Issue body (Markdown).' },
                labels: { type: 'array', items: { type: 'string' }, description: 'Labels to apply.' },
                assignees: { type: 'array', items: { type: 'string' }, description: 'Assignees to set.' },
            },
            required: ['title'],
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
            const title = requiredString(args, 'title');
            if (title === null)
                return err('bad-args', '`title` is required');
            const body = optionalString(args, 'body');
            const labels = Array.isArray(args.labels) ? args.labels.filter((item) => typeof item === 'string') : [];
            const assignees = Array.isArray(args.assignees) ? args.assignees.filter((item) => typeof item === 'string') : [];
            const issue = await ghApi(`repos/${resolution.repo}/issues`, {
                token: auth.auth.token,
                host: auth.auth.host,
                signal: exec.signal,
                method: 'POST',
                body: { title, ...body !== undefined ? { body } : {}, ...labels.length > 0 ? { labels } : {}, ...assignees.length > 0 ? { assignees } : {} },
            });
            return { status: 'ok', repo: resolution.repo, number: issue.number ?? 0, url: issue.html_url ?? '', state: issue.state ?? 'open' };
        },
    };
}
/**
 * `gh_issue_update` — edit an issue, its labels/assignees, or add a comment.
 * @param runtime - plugin runtime.
 * @returns the tool definition.
 */
export function issueUpdateTool(runtime) {
    return {
        name: 'gh_issue_update',
        description: 'Update an issue: title, body, state, labels, assignees, or add a comment.',
        parameters: {
            type: 'object',
            additionalProperties: false,
            properties: {
                repo: { type: 'string', description: 'Repository as `owner/repo` (defaults to the workspace remote).' },
                number: { type: 'integer', description: 'Issue number.' },
                title: { type: 'string', description: 'New title.' },
                body: { type: 'string', description: 'New body.' },
                state: { type: 'string', enum: ['open', 'closed'], description: 'New state.' },
                addLabels: { type: 'array', items: { type: 'string' }, description: 'Labels to add.' },
                removeLabels: { type: 'array', items: { type: 'string' }, description: 'Labels to remove.' },
                assignees: { type: 'array', items: { type: 'string' }, description: 'Assignees to set.' },
                comment: { type: 'string', description: 'Comment to add after the update.' },
            },
            required: ['number'],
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
            const number = optionalInt(args, 'number', 0, 1_000_000);
            if (number <= 0)
                return err('bad-args', '`number` is required');
            const opts = { token: auth.auth.token, host: auth.auth.host, signal: exec.signal };
            const patch = {};
            const title = optionalString(args, 'title');
            if (title !== undefined)
                patch.title = title;
            const body = optionalString(args, 'body');
            if (body !== undefined)
                patch.body = body;
            const state = optionalString(args, 'state');
            if (state !== undefined)
                patch.state = state;
            if (Object.keys(patch).length > 0)
                await ghApi(`repos/${resolution.repo}/issues/${number}`, { ...opts, method: 'PATCH', body: patch });
            const addLabels = Array.isArray(args.addLabels) ? args.addLabels.filter((item) => typeof item === 'string') : [];
            if (addLabels.length > 0)
                await ghApi(`repos/${resolution.repo}/issues/${number}/labels`, { ...opts, method: 'POST', body: { labels: addLabels } });
            const removeLabels = Array.isArray(args.removeLabels) ? args.removeLabels.filter((item) => typeof item === 'string') : [];
            for (const label of removeLabels) {
                await ghApi(`repos/${resolution.repo}/issues/${number}/labels/${encodeURIComponent(label)}`, { ...opts, method: 'DELETE' }).catch(() => undefined);
            }
            const assignees = Array.isArray(args.assignees) ? args.assignees.filter((item) => typeof item === 'string') : [];
            if (assignees.length > 0)
                await ghApi(`repos/${resolution.repo}/issues/${number}/assignees`, { ...opts, method: 'POST', body: { assignees } });
            const comment = optionalString(args, 'comment');
            let commentId = 0;
            if (comment !== undefined) {
                const created = await ghApi(`repos/${resolution.repo}/issues/${number}/comments`, { ...opts, method: 'POST', body: { body: comment } });
                commentId = created.id ?? 0;
            }
            const updated = await ghApi(`repos/${resolution.repo}/issues/${number}`, opts);
            return {
                status: 'ok',
                repo: resolution.repo,
                number: updated.number ?? number,
                title: updated.title ?? '',
                state: updated.state ?? '',
                url: updated.html_url ?? '',
                ...commentId > 0 ? { commentId } : {},
            };
        },
    };
}
//# sourceMappingURL=pulls.js.map