/** The action name each write tool maps to. */
const ACTION_BY_TOOL = {
    gh_pr_create: 'pr.create',
    gh_pr_update: 'pr.update',
    gh_pr_review: 'pr.review',
    gh_pr_comment: 'pr.comment',
    gh_pr_merge: 'pr.merge',
    gh_issue_create: 'issue.create',
    gh_issue_update: 'issue.update',
    gh_push_files: 'push.files',
    gh_git_push: 'push.git',
    gh_workflow: 'workflow',
    gh_api: 'api.write',
};
/**
 * Whether the configured allowlist permits an action.
 * @param config - plugin configuration.
 * @param action - the action name.
 * @returns true when `*` or the action itself is listed.
 */
export function actionAllowed(config, action) {
    return config.allowedActions.includes('*') || config.allowedActions.includes(action);
}
/**
 * Human-readable reason for one write prompt.
 * @param tool - tool name.
 * @param args - the frozen call arguments.
 * @returns the reason shown in the approval card.
 */
export function approvalReason(tool, args) {
    const repo = typeof args.repo === 'string' ? args.repo : 'the current repository';
    const number = typeof args.number === 'number' ? ` #${args.number}` : '';
    switch (tool) {
        case 'gh_pr_create':
            return `create pull request "${String(args.title ?? '')}" in ${repo}`;
        case 'gh_pr_update':
            return `update pull request${number} in ${repo}`;
        case 'gh_pr_review':
            return `submit review (${String(args.action ?? '')}) on pull request${number} in ${repo}`;
        case 'gh_pr_comment':
            return `comment on pull request${number} in ${repo}`;
        case 'gh_pr_merge':
            return `merge pull request${number} in ${repo} (${String(args.method ?? 'squash')})`;
        case 'gh_issue_create':
            return `create issue "${String(args.title ?? '')}" in ${repo}`;
        case 'gh_issue_update':
            return `update issue${number} in ${repo}`;
        case 'gh_push_files':
            return `commit ${Array.isArray(args.files) ? args.files.length : 0} file change(s) to ${String(args.branch ?? 'a branch')} in ${repo}`;
        case 'gh_git_push':
            return `push branch ${String(args.branch ?? '(current)')} of ${repo} to its remote${args.force === true ? ' with force-with-lease' : ''}`;
        case 'gh_workflow':
            return `run GitHub Actions action "${String(args.action ?? '')}" in ${repo}`;
        case 'gh_api': {
            const method = String(args.method ?? 'GET').toUpperCase();
            return `call GitHub API ${method} ${String(args.path ?? '')}`;
        }
        default:
            return `perform ${tool}`;
    }
}
/**
 * Register the approval gate.
 * @param ctx - plugin context.
 * @param config - plugin configuration.
 * @returns the effect disposer.
 */
export function registerApprovalGate(ctx, config) {
    return ctx.on('tools/pre-execute', async (exec, next) => {
        const action = ACTION_BY_TOOL[exec.name];
        if (action === undefined)
            return next();
        // A read-only `gh_api` call needs no approval.
        if (exec.name === 'gh_api') {
            const method = String(exec.arguments.method ?? 'GET').toUpperCase();
            if (method === 'GET' || method === 'HEAD')
                return next();
        }
        if (!actionAllowed(config, action)) {
            return { kind: 'deny', reason: `dsh-github: action "${action}" is not in allowedActions` };
        }
        return { kind: 'ask', reason: `dsh-github: ${approvalReason(exec.name, exec.arguments)}` };
    });
}
//# sourceMappingURL=approval.js.map