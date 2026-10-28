import { GhError } from '../gh.js';
import { err } from './shared.js';
import { accountTool, commitTool, fileTool, repoTool, searchTool, treeTool } from './repos.js';
import { issueCreateTool, issueTool, issueUpdateTool, prCommentTool, prCreateTool, prMergeTool, prReviewTool, prTool, prUpdateTool } from './pulls.js';
import { apiTool, checksTool, gitPushTool, pushFilesTool, workflowTool } from './write.js';
/** Tools that mutate GitHub state and therefore pass through the approval gate. */
export const WRITE_TOOLS = new Set([
    'gh_pr_create',
    'gh_pr_update',
    'gh_pr_review',
    'gh_pr_comment',
    'gh_pr_merge',
    'gh_issue_create',
    'gh_issue_update',
    'gh_push_files',
    'gh_git_push',
    'gh_workflow',
    'gh_api',
]);
/**
 * Tools that mix reads and writes.
 *
 * They stay registered in a read-only deployment because their read actions
 * are useful (`gh_workflow` `logs`, GET `gh_api`), and each tool refuses its
 * own mutating actions when `readOnly` is set.
 */
export const MIXED_TOOLS = new Set(['gh_workflow', 'gh_api']);
/**
 * Translate a failed `gh` invocation into the canonical error value.
 * @param error - the failure.
 * @returns the error value, or null when the failure is not a `gh` failure.
 */
function ghFailure(error) {
    if (!(error instanceof GhError))
        return null;
    if (error.code === 'gh-missing') {
        return err('gh-missing', error.message, 'Install the GitHub CLI (`brew install gh` on macOS, `winget install GitHub.cli` on Windows) and restart DSH.');
    }
    const status = /\(HTTP (\d{3})\)/u.exec(error.stderr)?.[1];
    if (status === '401')
        return err('unauthorized', 'GitHub rejected the credential (HTTP 401)', 'Reconnect GitHub from the composer button or the plugin settings.');
    if (status === '403')
        return err('forbidden', `GitHub refused the request (HTTP 403): ${error.message}`, 'The token may lack a scope, or the repository may be restricted.');
    if (status === '404')
        return err('not-found', `GitHub returned 404: ${error.message}`, 'Check the repository, path, ref, or number — or the token may not see this resource.');
    if (status === '422')
        return err('invalid', `GitHub rejected the request (HTTP 422): ${error.message}`);
    if (status === '429')
        return err('rate-limited', 'GitHub rate limit reached', 'Wait for the limit to reset, then retry.');
    return err(error.code === 'graphql-failed' ? 'graphql-failed' : 'gh-failed', error.message);
}
/** Wrap a tool so a `gh` failure becomes a canonical error value instead of a throw. */
function guarded(tool) {
    return {
        ...tool,
        async execute(args, exec) {
            try {
                return await tool.execute(args, exec);
            }
            catch (error) {
                const value = ghFailure(error);
                if (value !== null)
                    return value;
                throw error;
            }
        },
    };
}
/**
 * Build every tool definition for one plugin instance.
 * @param runtime - the plugin runtime.
 * @returns the tool definitions in registration order.
 */
export function createTools(runtime) {
    const tools = [
        accountTool(runtime),
        repoTool(runtime),
        fileTool(runtime),
        treeTool(runtime),
        searchTool(runtime),
        commitTool(runtime),
        prTool(runtime),
        prCreateTool(runtime),
        prUpdateTool(runtime),
        prReviewTool(runtime),
        prCommentTool(runtime),
        prMergeTool(runtime),
        issueTool(runtime),
        issueCreateTool(runtime),
        issueUpdateTool(runtime),
        pushFilesTool(runtime),
        gitPushTool(runtime),
        checksTool(runtime),
        workflowTool(runtime),
        apiTool(runtime),
    ];
    return tools.map(guarded);
}
//# sourceMappingURL=index.js.map