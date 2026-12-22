import { GhError, redact } from '../gh.js';
import { isMutatingCall, takePreparedWrite, writeDenied } from '../approval.js';
import { boundedResult, cap, err, invalidArguments, withLifetime } from './shared.js';
import { readRepositoryTarget } from './targets.js';
import { accountTool, commitTool, fileTool, repoTool, searchTool, treeTool } from './repos.js';
import { issueCreateTool, issueTool, issueUpdateTool, prCommentTool, prCreateTool, prMergeTool, prReviewTool, prTool, prUpdateTool } from './pulls.js';
import { apiTool, checksTool, gitPushTool, pushFilesTool, workflowTool } from './write.js';
export { MIXED_TOOLS, WRITE_TOOLS } from '../approval.js';
// Existing issues, PRs and threads verify their own repository in the item read.
// These actions have no such item, so verify the canonical name once after approval.
const repositoryWrites = new Set(['bgh_issue_create', 'bgh_pr_create', 'bgh_push_files', 'bgh_workflow']);
const guidance = {
    'gh-missing': 'Install GitHub CLI and restart DSH.',
    'not-connected': 'Open GitHub in the sidebar or run gh auth login in a terminal.',
    'forbidden': 'Check repository permissions and GitHub organization access.',
    'not-found': 'Check the repository, path, ref and GitHub account.',
    'rate-limit': 'Wait for the rate limit to reset.',
    'conflict': 'Read the current state again before proposing a change.',
    'output-limit': 'Request a smaller page or fewer sections.',
};
function failure(error, write) {
    const code = error instanceof GhError ? error.code : 'unexpected';
    const message = error instanceof GhError ? cap(redact(error.message), 500) : 'Unable to complete the GitHub operation.';
    const hint = write ? 'Check the remote state before retrying. Changes may have been applied.' : guidance[code];
    return err(code, message, hint);
}
function guarded(runtime, tool) {
    return {
        ...tool,
        isConcurrencySafe: args => !invalidArguments(tool.parameters, args) && !isMutatingCall(tool.name, args),
        async execute(args, exec) {
            const malformed = invalidArguments(tool.parameters, args);
            if (malformed)
                return err('bad-args', malformed);
            const write = isMutatingCall(tool.name, args);
            let dispatched = false;
            let call = exec;
            try {
                call = withLifetime(runtime, exec);
                let validated = args;
                if (write) {
                    const denied = writeDenied(runtime.config, tool.name);
                    if (denied)
                        return err(runtime.config.readOnly ? 'read-only' : 'action-disabled', denied);
                    const prepared = takePreparedWrite(runtime, exec, tool.name, args);
                    if (!prepared)
                        return err('approval-required', 'A fresh DSH approval is required for this exact action.');
                    // The approval scope can be torn down while the CLI is still rechecking
                    // a destination. Cancel the outstanding read and every dependent write.
                    call = { ...call, signal: AbortSignal.any([call.signal, prepared.lifecycle]) };
                    const identity = await runtime.store.status(call.signal, true);
                    if (identity.login !== prepared.login || prepared.lifecycle.aborted) {
                        return err('account-changed', 'GitHub account or session changed. Request approval again.');
                    }
                    validated = prepared.target;
                    if (repositoryWrites.has(tool.name)) {
                        await readRepositoryTarget(String(validated.repo), {
                            host: runtime.config.host, signal: call.signal, timeoutMs: runtime.config.commandTimeoutMs,
                        });
                    }
                }
                call.signal.throwIfAborted();
                dispatched = write;
                const raw = await tool.execute(validated, call);
                const wantsDiff = (tool.name === 'bgh_pr' && Array.isArray(args.include)
                    && (args.include.includes('diff') || args.include.includes('patches')))
                    || (tool.name === 'bgh_commit' && args.includePatch === true);
                // A tiny read limit must never turn a successful mutation receipt into a retryable error.
                const budget = write ? 128_000 : runtime.config.maxReadChars + (wantsDiff ? runtime.config.maxDiffChars : 0);
                return boundedResult(raw, budget);
            }
            catch (error) {
                if (call.signal.aborted || runtime.lifetime?.aborted) {
                    return err('cancelled', 'GitHub operation cancelled.', dispatched ? 'Check remote state before retrying.' : undefined);
                }
                return failure(error, dispatched);
            }
            finally {
                if (dispatched)
                    runtime.onWrite?.();
            }
        },
    };
}
export function createTools(runtime) {
    return [
        accountTool(runtime), repoTool(runtime), fileTool(runtime), treeTool(runtime), searchTool(runtime), commitTool(runtime),
        prTool(runtime), prCreateTool(runtime), prUpdateTool(runtime), prReviewTool(runtime), prCommentTool(runtime), prMergeTool(runtime),
        issueTool(runtime), issueCreateTool(runtime), issueUpdateTool(runtime),
        pushFilesTool(runtime), gitPushTool(runtime), checksTool(runtime), workflowTool(runtime), apiTool(runtime),
    ].map(tool => guarded(runtime, tool));
}
//# sourceMappingURL=index.js.map