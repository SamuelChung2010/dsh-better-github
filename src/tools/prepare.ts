/** Read-only checks that pin the actual target before DSH presents a write. */
import { GhError, ghApi, ghGraphql, isLogin, redact } from '../gh.js'
import { isBranch, preparePush, readWorkspace } from '../git.js'
import type { ToolExecutionLike } from '../types.js'
import { isRepoPath, optionalString, resolveRepo, type ToolRuntime } from './shared.js'
import { parseReviewComments } from './pulls.js'

type Args = Record<string, unknown>

export class InvalidWrite extends Error {}

function check(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new InvalidWrite(reason)
}

function validateFiles(args: Args): void {
  const files = args.files as Args[]
  check(files.length > 0 && files.length <= 25, 'Provide between 1 and 25 file changes.')
  const paths = new Set<string>()
  let bytes = 0
  for (const file of files) {
    const path = file.path as string
    check(isRepoPath(path) && path.trim() === path && !paths.has(path), 'Each file needs a unique repository-relative path.')
    paths.add(path)
    if (file.delete === true) {
      check(file.content === undefined && file.encoding === undefined, 'Deletion cannot include new content.')
      continue
    }
    check(typeof file.content === 'string', 'Each file needs content or an explicit deletion.')
    bytes += Buffer.byteLength(file.content)
    check(bytes <= 1_000_000, 'Combined file contents exceed 1 MB.')
    if (file.encoding === 'base64') {
      const decoded = Buffer.from(file.content, 'base64')
      check(decoded.toString('base64') === file.content, 'Use canonical base64 encoding.')
      const text = decoded.toString('utf8')
      check(redact(text) === text, 'Remove credentials before committing.')
    }
  }
  for (const path of paths) {
    check(![...paths].some(other => path.startsWith(other + '/')), 'A file and its descendant cannot be changed together.')
  }
}

function validateReview(args: Args): void {
  const parsed = parseReviewComments(args.comments)
  if (!parsed.ok) throw new InvalidWrite(parsed.error.message)
  const body = optionalString(args, 'body')
  if (args.action === 'resolve-thread' || args.action === 'unresolve-thread') {
    check(optionalString(args, 'threadId') && !body && !parsed.comments.length && !args.expectedHeadSha, 'Thread actions need only a threadId.')
    return
  }
  check(args.threadId === undefined, 'Only thread actions accept threadId.')
  check(args.action !== 'request-changes' || body, 'Requesting changes requires an explanation.')
  check(args.action !== 'comment' || body || parsed.comments.length, 'Provide a review body or an inline comment.')
}

function validateWorkflow(args: Args): void {
  check(args.branch === undefined && args.limit === undefined && args.page === undefined,
    'Use branch filters and pagination only for workflow reads.')
  if (args.action === 'rerun') {
    check(args.runId && args.workflow === undefined && args.ref === undefined, 'Provide the run id to rerun, without a workflow or ref.')
  } else {
    check(args.runId === undefined && args.failedOnly === undefined, 'Dispatch requires a workflow and ref, without a run id or failedOnly.')
    check(typeof args.workflow === 'string' && /^(?:[1-9]\d*|[\w.-]+\.ya?ml)$/u.test(args.workflow),
      'Specify a numeric workflow id or a workflow YAML filename.')
    check(typeof args.ref === 'string' && isBranch(args.ref), 'Specify the workflow branch or tag.')
  }
}

/** Reject unknown or contradictory operands rather than silently choosing a different action. */
function validateWrite(name: string, args: Args): void {
  if (name === 'bgh_push_files') validateFiles(args)
  const text = JSON.stringify(args)
  check(redact(text) === text, 'Remove credential-like values before submitting a change.')
  for (const key of ['base', 'branch', 'baseBranch']) {
    if (typeof args[key] === 'string') check(isBranch(args[key]), 'Specify a valid branch name.')
  }
  for (const key of ['labels', 'addLabels', 'removeLabels', 'assignees', 'reviewers']) {
    const list = args[key] as string[] | undefined
    if (!list) continue
    check(key === 'assignees' || list.length > 0, 'Supply at least one entry in ' + key + '.')
    check(new Set(list.map(item => item.toLowerCase())).size === list.length, 'Remove duplicate entries in ' + key + '.')
    check(list.length <= (key === 'assignees' ? 10 : 30) &&
      list.every(item => item.trim() !== '' && item.length <= 100 && item !== '.' && item !== '..'), 'Invalid ' + key + '.')
    if (key === 'assignees' || key === 'reviewers') check(list.every(isLogin), 'Use GitHub logins without @.')
  }
  if (args.comment !== undefined) check(optionalString(args, 'comment'), 'Provide a non-empty comment.')
  if (Array.isArray(args.addLabels) && Array.isArray(args.removeLabels)) {
    const removed = new Set(args.removeLabels.map(item => String(item).toLowerCase()))
    check(!args.addLabels.some(label => removed.has(String(label).toLowerCase())), 'Cannot add and remove the same label.')
  }
  if (name.endsWith('_update')) {
    check(Object.keys(args).some(key => key !== 'repo' && key !== 'number' && key !== 'expectedUpdatedAt'), 'Specify one or more changes.')
  }
  if (name === 'bgh_pr_merge') check(args.deleteBranch !== true, 'Branch deletion is not part of a merge. Manage branches separately.')
  if (name === 'bgh_git_push') {
    if (args.remote !== undefined) check(optionalString(args, 'remote'), 'Specify a remote name.')
  }
  if (name === 'bgh_pr_review') validateReview(args)
  if (name === 'bgh_workflow') validateWorkflow(args)
}

export async function prepareWrite(runtime: ToolRuntime, exec: ToolExecutionLike, name: string, args: Args): Promise<Args> {
  validateWrite(name, args)
  const opts = { host: runtime.config.host, signal: exec.signal, timeoutMs: runtime.config.commandTimeoutMs }
  if (name === 'bgh_git_push') {
    const cwd = await runtime.workspaceDir(exec)
    const plan = await preparePush({
      cwd, ...opts, branch: optionalString(args, 'branch'), remote: optionalString(args, 'remote'), force: args.force === true,
    }).catch(error => {
      throw new InvalidWrite((error as NodeJS.ErrnoException).code ? 'Could not inspect the local Git repository.' : (error as Error).message)
    })
    return { ...args, ...plan, plan, cwd }
  }
  const resolution = await resolveRepo(runtime, exec, args.repo)
  if (!resolution.ok) throw new InvalidWrite(resolution.error.message)
  const { repo } = resolution
  const target: Args = { ...args, repo }

  if (name === 'bgh_pr_create') {
    const workspace = args.head === undefined ? await readWorkspace(await runtime.workspaceDir(exec), exec.signal, opts.host) : null
    const head = args.head ?? (workspace?.repo?.toLowerCase() === repo.toLowerCase() ? workspace.branch : null)
    check(typeof head === 'string', 'Specify a remote head branch for this repository.')
    const parts = head.split(':')
    check(parts.length <= 2 && (parts.length === 1 || isLogin(parts[0]!)) && isBranch(parts.at(-1)!), 'Invalid PR head branch.')
    const base = args.base ?? (await ghApi<{ default_branch?: string }>('repos/' + repo, opts)).default_branch
    check(typeof base === 'string' && isBranch(base), 'Could not determine the target branch. Specify base.')
    check(head !== base, 'The head and base must differ.')
    return { ...target, head, base }
  }

  if (name === 'bgh_push_files') {
    const ref = async (branch: string) => {
      const data = await ghApi<{ object?: { sha?: string } }>('repos/' + repo + '/git/ref/heads/' + encodeURIComponent(branch), opts)
      check(data.object?.sha && /^[a-f0-9]{40}$/u.test(data.object.sha), 'Could not resolve the branch commit.')
      return data.object.sha
    }
    try {
      return { ...target, previousHead: await ref(args.branch as string), createBranch: false }
    } catch (error) {
      if (!(error instanceof GhError) || error.code !== 'not-found' || typeof args.baseBranch !== 'string') throw error
      return { ...target, previousHead: await ref(args.baseBranch), createBranch: true }
    }
  }

  if (name === 'bgh_issue_update') {
    const issue = await ghApi<{ number?: number; pull_request?: unknown; updated_at?: string; repository_url?: string }>(
      'repos/' + repo + '/issues/' + String(args.number), opts)
    // GitHub also accepts PR numbers on issue endpoints. Keep the permissions separate.
    check(issue.number === args.number && !issue.pull_request, 'This target is not an issue. For a pull request, use a PR tool.')
    check(!issue.repository_url || issue.repository_url.toLowerCase().endsWith('/repos/' + repo.toLowerCase()), 'The issue repository changed.')
    check(args.expectedUpdatedAt === undefined || args.expectedUpdatedAt === issue.updated_at, 'Read the updated issue before editing it.')
    target.updatedAt = issue.updated_at
  }
  if (name.startsWith('bgh_pr_')) {
    if (args.threadId) {
      // GraphQL node IDs are global. Verify the thread belongs to the named PR.
      const data = await ghGraphql<{ node?: { pullRequest?: { number?: number; repository?: { nameWithOwner?: string } } } }>(
        'query($id:ID!){node(id:$id){... on PullRequestReviewThread{pullRequest{number repository{nameWithOwner}}}}}',
        { id: args.threadId }, opts)
      const parent = data.node?.pullRequest
      check(parent?.number === args.number && parent?.repository?.nameWithOwner?.toLowerCase() === repo.toLowerCase(),
        'The review thread does not belong to the selected pull request.')
      return target
    }
    const pr = await ghApi<{
      number?: number; head?: { sha?: string; ref?: string }; base?: { ref?: string; repo?: { full_name?: string } }
      node_id?: string; state?: string; draft?: boolean; mergeable?: boolean; updated_at?: string
    }>('repos/' + repo + '/pulls/' + String(args.number), opts)
    check(pr.number === args.number, 'This target is not a pull request.')
    check(!pr.base?.repo?.full_name || pr.base.repo.full_name.toLowerCase() === repo.toLowerCase(), 'The pull request repository changed.')
    if (name === 'bgh_pr_update') {
      check(args.expectedUpdatedAt === undefined || args.expectedUpdatedAt === pr.updated_at, 'Read the updated pull request before editing it.')
      target.updatedAt = pr.updated_at
    }
    if (name === 'bgh_pr_merge' || name === 'bgh_pr_review') {
      check(pr.head?.sha && /^[a-f0-9]{40}$/u.test(pr.head.sha), 'Could not pin the pull request head.')
      check(args.expectedHeadSha === undefined || args.expectedHeadSha === pr.head.sha, 'The reviewed commit changed. Review the latest head first.')
      target.headSha = pr.head.sha
      if (name === 'bgh_pr_merge') {
        check(pr.state !== 'closed' && !pr.draft && pr.mergeable !== false, 'Resolve conflicts and open the PR for review before merging.')
        check(pr.base?.ref && isBranch(pr.base.ref), 'Could not pin the pull request base branch.')
        target.base = pr.base.ref
        if (pr.head.ref && isBranch(pr.head.ref)) target.head = pr.head.ref
      }
    }
    if (args.draft !== undefined) {
      check(pr.node_id, 'Could not resolve the pull request node.')
      target.nodeId = pr.node_id
    }
  }
  return target
}
