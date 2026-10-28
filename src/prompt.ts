/**
 * System-prompt guidance for the GitHub tools.
 * @module dsh-gh/prompt
 */

/** The section text shown to the model when the plugin is active. */
export const PROMPT_TEXT = [
  'GitHub is available through the `gh_*` tools. The user connects an account in the GitHub panel (composer button or plugin settings); the credential is resolved on the host and is never shown to you.',
  '',
  'Working rules:',
  '- Start with reads: `gh_account` to confirm who is connected, `gh_repo` / `gh_file` / `gh_tree` / `gh_search` to inspect any repository the account can see (not only the workspace), `gh_pr` and `gh_commit` for pull requests and history.',
  '- `gh_pr` has two modes: `action: "list"` to triage pull requests (filter by `state`, `author`, `label`, `base`) and `action: "read"` for one PR. Prefer an explicit `include` list so large diffs and thread lists stay out of context until needed.',
  '- Review code with `gh_pr_review`: `comments` adds inline comments on `path`/`line` pairs in the same call as the review, so post every finding at once. `gh_pr_comment` is for the conversation, not the diff.',
  '- Mutations are approval-gated: `gh_pr_create`, `gh_pr_update`, `gh_pr_review`, `gh_pr_comment`, `gh_pr_merge`, `gh_issue_create`, `gh_issue_update`, `gh_push_files`, `gh_git_push`, `gh_workflow` `rerun`/`dispatch`, and non-GET `gh_api` ask the user first. Reading (`gh_workflow` list/view/logs, GET `gh_api`) does not prompt. Explain what will change before calling a write.',
  '- "Push changes" has two forms: `gh_push_files` commits file contents straight to a remote branch through the Git Data API (works without a local clone), while `gh_git_push` pushes the workspace branch. The head branch must exist on the remote before `gh_pr_create`.',
  '- Never paste a token into a tool argument. If a call reports `not-connected`, ask the user to connect GitHub instead of retrying.',
  '- Report PR/issue/commit URLs from tool results so the user can open them.',
].join('\n')

/** Minimal structural view of the system-prompt service. */
interface SystemPromptLike {
  section(spec: { name: string; order: number; text: string; interpolate?: boolean }): void
}

/**
 * Register the guidance section.
 * @param ctx - plugin context.
 * @returns the effect disposer, or undefined when the service is absent.
 */
export function registerPrompt(ctx: { inject: (deps: string[], fn: (ctx: { systemPrompt?: SystemPromptLike }) => void) => () => void }): (() => void) | undefined {
  return ctx.inject(['systemPrompt'], (host) => {
    host.systemPrompt?.section({ name: 'dsh-gh', order: 112, text: PROMPT_TEXT, interpolate: false })
  })
}
