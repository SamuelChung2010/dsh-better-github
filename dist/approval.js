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
/** `gh_workflow` actions that only read and never need approval. */
export const WORKFLOW_READ_ACTIONS = new Set(['list-workflows', 'list-runs', 'view-run', 'logs']);
/**
 * Whether a tool call changes GitHub state.
 *
 * Most tools are wholly read-only or wholly mutating, but two are mixed:
 * `gh_workflow` only mutates for `rerun` and `dispatch`, and `gh_api` only
 * mutates for a method other than GET/HEAD. Classifying by argument keeps a
 * read of CI logs from raising a write prompt, and keeps a read-only
 * deployment able to inspect Actions.
 * @param tool - the tool name.
 * @param args - the call arguments.
 * @returns true when the call needs the approval gate.
 */
export function isMutatingCall(tool, args) {
    if (tool === 'gh_workflow') {
        const action = typeof args.action === 'string' && args.action.trim() !== '' ? args.action.trim() : 'list-runs';
        return !WORKFLOW_READ_ACTIONS.has(action);
    }
    if (tool === 'gh_api') {
        const method = String(args.method ?? 'GET').toUpperCase();
        return method !== 'GET' && method !== 'HEAD';
    }
    return ACTION_BY_TOOL[tool] !== undefined;
}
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
        // Mixed tools (`gh_workflow`, `gh_api`) only prompt for their mutating actions.
        if (!isMutatingCall(exec.name, exec.arguments))
            return next();
        if (!actionAllowed(config, action)) {
            return { kind: 'deny', reason: `dsh-gh: action "${action}" is not in allowedActions` };
        }
        return { kind: 'ask', reason: `dsh-gh: ${approvalReason(exec.name, exec.arguments)}` };
    });
}
//# sourceMappingURL=approval.js.map