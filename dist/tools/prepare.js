/** Read-only checks that pin the actual target before DSH presents a write. */
import { GhError, ghApi, isLogin, redact } from '../gh.js';
import { isBranch, preparePush, readWorkspace } from '../git.js';
import { isRepoPath, optionalString, resolveRepo } from './shared.js';
import { parseReviewComments, readRevision } from './pulls.js';
import { readRepositoryTarget, readTarget, verifyThreadTarget } from './targets.js';
export class InvalidWrite extends Error {
}
function check(ok, reason) {
    if (!ok)
        throw new InvalidWrite(reason);
}
function validateFiles(args) {
    const files = args.files;
    check(files.length > 0 && files.length <= 25, 'Provide between 1 and 25 file changes.');
    const paths = new Set();
    let bytes = 0;
    for (const file of files) {
        const path = file.path;
        check(isRepoPath(path) && path.trim() === path && !paths.has(path), 'Each file needs a unique repository-relative path.');
        paths.add(path);
        if (file.delete === true) {
            check(file.content === undefined && file.encoding === undefined, 'Deletion cannot include new content.');
            continue;
        }
        check(typeof file.content === 'string', 'Each file needs content or an explicit deletion.');
        bytes += Buffer.byteLength(file.content);
        check(bytes <= 1_000_000, 'Combined file contents exceed 1 MB.');
        if (file.encoding === 'base64') {
            const decoded = Buffer.from(file.content, 'base64');
            check(decoded.toString('base64') === file.content, 'Use canonical base64 encoding.');
            const text = decoded.toString('utf8');
            check(redact(text) === text, 'Remove credentials before committing.');
        }
    }
    for (const path of paths) {
        check(![...paths].some(other => path.startsWith(other + '/')), 'A file and its descendant cannot be changed together.');
    }
}
function validateReview(args) {
    const parsed = parseReviewComments(args.comments);
    if (!parsed.ok)
        throw new InvalidWrite(parsed.error.message);
    const body = optionalString(args, 'body');
    if (args.action === 'reply-thread') {
        check(optionalString(args, 'threadId') && body && !parsed.comments.length && !args.expectedHeadSha && !args.expectedBase, 'Reply with a threadId and body only.');
        return;
    }
    if (args.action === 'resolve-thread' || args.action === 'unresolve-thread') {
        check(optionalString(args, 'threadId') && !body && !parsed.comments.length && !args.expectedHeadSha && !args.expectedBase, 'Thread actions need only a threadId.');
        return;
    }
    check(args.threadId === undefined, 'Only thread actions accept threadId.');
    check(args.action === 'approve' || body, 'Comment and request-changes reviews need a top-level body even with inline comments.');
}
function validateWorkflow(args) {
    check(args.branch === undefined && args.limit === undefined && args.page === undefined, 'Use branch filters and pagination only for workflow reads.');
    if (args.action === 'rerun') {
        check(args.runId && args.workflow === undefined && args.ref === undefined, 'Provide the run id to rerun, without a workflow or ref.');
    }
    else {
        check(args.runId === undefined && args.failedOnly === undefined, 'Dispatch requires a workflow and ref, without a run id or failedOnly.');
        check(typeof args.workflow === 'string' && /^(?:[1-9]\d*|[\w.-]+\.ya?ml)$/u.test(args.workflow), 'Specify a numeric workflow id or a workflow YAML filename.');
        check(typeof args.ref === 'string' && isBranch(args.ref), 'Specify the workflow branch or tag.');
    }
}
/** Reject unknown or contradictory operands rather than silently choosing a different action. */
function validateWrite(name, args) {
    if (name === 'bgh_push_files')
        validateFiles(args);
    const text = JSON.stringify(args);
    check(redact(text) === text, 'Remove credential-like values before submitting a change.');
    for (const key of ['base', 'branch', 'baseBranch']) {
        if (typeof args[key] === 'string')
            check(isBranch(args[key]), 'Specify a valid branch name.');
    }
    for (const key of ['labels', 'addLabels', 'removeLabels', 'assignees', 'reviewers']) {
        const list = args[key];
        if (!list)
            continue;
        check(key === 'assignees' || list.length > 0, 'Supply at least one entry in ' + key + '.');
        check(new Set(list.map(item => item.toLowerCase())).size === list.length, 'Remove duplicate entries in ' + key + '.');
        check(list.length <= (key === 'assignees' ? 10 : 30) &&
            list.every(item => item.trim() !== '' && item.length <= 100 && item !== '.' && item !== '..'), 'Invalid ' + key + '.');
        if (key === 'assignees' || key === 'reviewers')
            check(list.every(isLogin), 'Use GitHub logins without @.');
    }
    if (args.comment !== undefined)
        check(optionalString(args, 'comment'), 'Provide a non-empty comment.');
    if (Array.isArray(args.addLabels) && Array.isArray(args.removeLabels)) {
        const removed = new Set(args.removeLabels.map(item => String(item).toLowerCase()));
        check(!args.addLabels.some(label => removed.has(String(label).toLowerCase())), 'Cannot add and remove the same label.');
    }
    if (name.endsWith('_update')) {
        check(Object.keys(args).some(key => key !== 'repo' && key !== 'number' && key !== 'expectedUpdatedAt'), 'Specify one or more changes.');
    }
    if (name === 'bgh_pr_merge')
        check(args.deleteBranch !== true, 'Branch deletion is not part of a merge. Manage branches separately.');
    if (name === 'bgh_git_push') {
        if (args.remote !== undefined)
            check(optionalString(args, 'remote'), 'Specify a remote name.');
    }
    if (name === 'bgh_pr_review')
        validateReview(args);
    if (name === 'bgh_workflow')
        validateWorkflow(args);
}
export async function prepareWrite(runtime, exec, name, args, login) {
    validateWrite(name, args);
    const opts = { host: runtime.config.host, signal: exec.signal, timeoutMs: runtime.config.commandTimeoutMs };
    if (name === 'bgh_git_push') {
        const cwd = await runtime.workspaceDir(exec);
        const plan = await preparePush({
            cwd, ...opts, branch: optionalString(args, 'branch'), remote: optionalString(args, 'remote'), force: args.force === true,
        }).catch(error => {
            throw new InvalidWrite(error.code ? 'Could not inspect the local Git repository.' : error.message);
        });
        return { ...args, ...plan, plan, cwd };
    }
    const resolution = await resolveRepo(runtime, exec, args.repo);
    if (!resolution.ok)
        throw new InvalidWrite(resolution.error.message);
    const { repo } = resolution;
    const target = { ...args, repo };
    if (name === 'bgh_pr_create') {
        const workspace = args.head === undefined ? await readWorkspace(await runtime.workspaceDir(exec), exec.signal, opts.host) : null;
        const head = args.head ?? (workspace?.repo?.toLowerCase() === repo.toLowerCase() ? workspace.branch : null);
        check(typeof head === 'string', 'Specify a remote head branch for this repository.');
        const parts = head.split(':');
        check(parts.length <= 2 && (parts.length === 1 || isLogin(parts[0])) && isBranch(parts.at(-1)), 'Invalid PR head branch.');
        const base = args.base ?? (await readRepositoryTarget(repo, opts)).default_branch;
        check(typeof base === 'string' && isBranch(base), 'Could not determine the target branch. Specify base.');
        check(head !== base, 'The head and base must differ.');
        return { ...target, head, base };
    }
    if (name === 'bgh_push_files') {
        const ref = async (branch) => {
            const data = await ghApi('repos/' + repo + '/git/ref/heads/' + encodeURIComponent(branch), opts);
            check(data.object?.sha && /^[a-f0-9]{40}$/u.test(data.object.sha), 'Could not resolve the branch commit.');
            return data.object.sha;
        };
        try {
            return { ...target, previousHead: await ref(args.branch), createBranch: false };
        }
        catch (error) {
            if (!(error instanceof GhError) || error.code !== 'not-found' || typeof args.baseBranch !== 'string')
                throw error;
            return { ...target, previousHead: await ref(args.baseBranch), createBranch: true };
        }
    }
    if (name === 'bgh_issue_update') {
        const issue = await readTarget('issue', target, opts);
        check(args.expectedUpdatedAt === undefined || args.expectedUpdatedAt === issue.updated_at, 'Read the updated issue before editing it.');
        target.updatedAt = issue.updated_at;
        target.nodeId = issue.node_id;
    }
    if (name.startsWith('bgh_pr_')) {
        if (args.threadId) {
            await verifyThreadTarget(target, opts);
            return target;
        }
        if (name === 'bgh_pr_merge' || name === 'bgh_pr_review') {
            const revision = await readRevision(target, opts, name === 'bgh_pr_merge');
            check(args.expectedHeadSha === undefined || args.expectedHeadSha === revision.headSha, 'The reviewed commit changed. Review the latest head first.');
            check(args.expectedBase === undefined || args.expectedBase === revision.base, 'The target branch changed. Review the latest comparison first.');
            if (args.action === 'approve' || args.action === 'request-changes') {
                check(revision.author !== login.toLowerCase(), 'Authors cannot approve or request changes on their own PR. Use a comment instead.');
            }
            return { ...target, ...revision };
        }
        const pr = await readTarget('pr', target, opts);
        target.nodeId = pr.node_id;
        if (name === 'bgh_pr_update') {
            check(args.expectedUpdatedAt === undefined || args.expectedUpdatedAt === pr.updated_at, 'Read the updated pull request before editing it.');
            target.updatedAt = pr.updated_at;
        }
        if (args.draft !== undefined)
            check(pr.node_id, 'Could not resolve the pull request node.');
    }
    return target;
}
//# sourceMappingURL=prepare.js.map