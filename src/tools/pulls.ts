/** Issue and pull-request tools. Inputs to writes already include their approved targets. */
import { ghApi, GhError, ghFailure, ghGraphql, ghJson, isLogin, isRepository, runGh, webBase, type GhOptions } from '../gh.js'
import { isBranch } from '../git.js'
import type { ToolDefinitionLike, ToolErrorValue } from '../types.js'
import { canMerge, readTarget, verifyThreadTarget } from './targets.js'
import {
  OUTPUT, cap, err, isRepoPath, optionalInt, optionalString, pageFields, pagination, parameters,
  repoField, resolveRepo, requireAuth, type ToolRuntime,
} from './shared.js'

type Args = Record<string, unknown>
const textField = { type: 'string' }
const numberField = { type: 'integer' }
const listField = { type: 'array', items: textField }
const stateField = { type: 'string', enum: ['open', 'closed'] }
const expectedHead = { type: 'string', description: 'Optional reviewed head SHA. A changed commit prevents submission.' }
const expectedBase = { type: 'string', description: 'Optional reviewed target branch.' }
const expectedEdit = { type: 'string', description: 'Optional updatedAt from the item you read. Prevents stale edits.' }
const FILES_LIMIT = 3_000
const listFilters = {
  action: { type: 'string', enum: ['read', 'list'] },
  author: textField, assignee: textField, label: textField, cursor: textField,
  sort: { type: 'string', enum: ['updated-desc', 'updated-asc', 'created-desc', 'created-asc', 'comments-desc'] },
  ...pageFields,
}

function options(runtime: ToolRuntime, signal: AbortSignal) {
  return { host: runtime.config.host, timeoutMs: runtime.config.commandTimeoutMs, signal }
}

const PR_FIELDS = [
  'number', 'title', 'state', 'isDraft', 'author', 'baseRefName', 'headRefName', 'headRefOid',
  'mergeable', 'mergeStateStatus', 'reviewDecision', 'additions', 'deletions', 'changedFiles',
  'url', 'body', 'createdAt', 'updatedAt', 'labels', 'assignees', 'reviewRequests',
  'statusCheckRollup', 'autoMergeRequest',
].join(',')

/** A pull request as `gh pr view --json` reports it. */
interface PrView {
  number?: number
  title?: string
  state?: string
  isDraft?: boolean
  author?: { login?: string }
  baseRefName?: string
  headRefName?: string
  headRefOid?: string
  mergeable?: string
  mergeStateStatus?: string
  reviewDecision?: string
  additions?: number
  deletions?: number
  changedFiles?: number
  url?: string
  body?: string
  createdAt?: string
  updatedAt?: string
  labels?: Array<{ name?: string }>
  assignees?: Array<{ login?: string }>
  reviewRequests?: Array<{ login?: string; name?: string }>
  statusCheckRollup?: Array<{ conclusion?: string; status?: string; state?: string; name?: string; context?: string; detailsUrl?: string; targetUrl?: string }>
  autoMergeRequest?: { enabledAt?: string; mergeMethod?: string } | null
}

/** Normalize a PR snapshot for the model. */
function snapshot(pr: PrView) {
  const rollup = pr.statusCheckRollup ?? []
  const counts = { total: rollup.length, success: 0, failure: 0, pending: 0, skipped: 0, neutral: 0 }
  for (const check of rollup) {
    const state = (check.conclusion || check.state || check.status || '').toUpperCase()
    if (state === 'SUCCESS' || state === 'PASS') counts.success += 1
    else if (state === 'SKIPPED') counts.skipped += 1
    else if (state === 'NEUTRAL') counts.neutral += 1
    else if (state === 'FAILURE' || state === 'FAIL' || state === 'ERROR' || state === 'CANCELLED' || state === 'TIMED_OUT' || state === 'ACTION_REQUIRED' || state === 'STARTUP_FAILURE') counts.failure += 1
    else counts.pending += 1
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
    autoMerge: pr.autoMergeRequest ?? null,
  }
}


interface PageInfo { hasNextPage: boolean; endCursor?: string }

interface ListItem {
  number: number
  title: string
  state: string
  url: string
  createdAt: string
  updatedAt: string
  author?: { login: string }
  labels?: { nodes: { name: string }[]; pageInfo?: PageInfo }
  assignees?: { nodes: { login: string }[]; pageInfo?: PageInfo }
  isDraft?: boolean
  headRefName?: string
  baseRefName?: string
  reviewDecision?: string
}

async function listItems(kind: 'issue' | 'pr', repo: string, args: Args, opts: GhOptions) {
  if (args.page && args.page !== 1) return err('bad-args', 'Use nextCursor as cursor for issue and PR lists.')
  const state = args.state ?? 'open'
  const filters = ['repo:' + repo, 'is:' + kind, 'sort:' + String(args.sort ?? 'updated-desc')]
  if (state !== 'all') filters.push('is:' + String(state))
  if (kind === 'pr' && state === 'closed') filters.push('is:unmerged')
  for (const key of ['author', 'assignee', 'label', 'base']) {
    const value = optionalString(args, key)
    if (value) filters.push(key + ':' + JSON.stringify(value))
  }
  const fragment = kind === 'pr' ? 'PullRequest' : 'Issue'
  const extra = kind === 'pr' ? 'isDraft headRefName baseRefName reviewDecision' : ''
  const query = 'query($q:String!,$limit:Int!,$after:String){search(query:$q,type:ISSUE,first:$limit,after:$after){'
    + 'issueCount pageInfo{hasNextPage endCursor} nodes{... on ' + fragment + ' {'
    + 'number title state author{login} url createdAt updatedAt labels(first:10){nodes{name} pageInfo{hasNextPage}} '
    + 'assignees(first:10){nodes{login} pageInfo{hasNextPage}} '
    + extra + '}}}}'
  const data = await ghGraphql<{ search: { nodes: ListItem[]; issueCount: number; pageInfo: PageInfo } }>(
    query, { q: filters.join(' '), limit: pagination(args).limit, after: args.cursor ?? null }, opts)
  const { nodes, issueCount, pageInfo } = data.search
  const rows = nodes.filter(node => node?.number).map(item => ({
    number: item.number, title: item.title, state: item.state, author: item.author?.login,
    url: item.url, createdAt: item.createdAt, updatedAt: item.updatedAt,
    labels: item.labels?.nodes.map(label => label.name), assignees: item.assignees?.nodes.map(user => user.login),
    ...item.labels?.pageInfo?.hasNextPage || item.assignees?.pageInfo?.hasNextPage ? { incomplete: true } : {},
    draft: item.isDraft, head: item.headRefName, base: item.baseRefName, reviewDecision: item.reviewDecision,
  }))
  const next = pageInfo.hasNextPage && rows.length > 0 && pageInfo.endCursor !== args.cursor ? pageInfo.endCursor : undefined
  return {
    status: 'ok', repo, action: 'list', count: rows.length, total: issueCount,
    incomplete: issueCount > 1000 || rows.length !== nodes.length || rows.some(row => row.incomplete) || (pageInfo.hasNextPage && !next),
    [kind === 'pr' ? 'pullRequests' : 'issues']: rows,
    ...next ? { nextCursor: next } : {},
  }
}

interface ThreadNode {
  id: string
  isResolved: boolean
  isOutdated: boolean
  path: string
  line?: number
  comments: { nodes: Array<{ author?: { login?: string }; body: string }>; pageInfo: PageInfo }
}

async function threads(repo: string, number: number, args: Args, opts: GhOptions) {
  const [owner, name] = repo.split('/')
  const result = await ghGraphql<{
    repository: { pullRequest: { reviewThreads: { nodes: ThreadNode[]; pageInfo: PageInfo } } }
  }>(
    'query($owner:String!,$name:String!,$number:Int!,$limit:Int!,$after:String){repository(owner:$owner,name:$name){'
      + 'pullRequest(number:$number){reviewThreads(first:$limit,after:$after){pageInfo{hasNextPage endCursor}'
      + 'nodes{id isResolved isOutdated path line comments(first:10){pageInfo{hasNextPage} nodes{author{login} body}}}}}}}',
    { owner, name, number, limit: pagination(args).limit, after: args.cursor ?? null }, opts)
  const section = result.repository.pullRequest.reviewThreads
  return {
    threads: section.nodes.map(thread => ({
      id: thread.id, resolved: thread.isResolved, outdated: thread.isOutdated, path: thread.path, line: thread.line,
      comments: thread.comments.nodes.map(item => ({ author: item.author?.login, body: cap(item.body, 2000) })),
      commentsTruncated: thread.comments.pageInfo.hasNextPage,
    })),
    ...section.pageInfo.hasNextPage ? { nextCursor: section.pageInfo.endCursor } : {},
  }
}

async function comments(repo: string, number: number, query: string, opts: GhOptions) {
  const items = await ghApi<Array<{ id: number; user?: { login: string }; body: string; created_at: string; html_url: string }>>(
    'repos/' + repo + '/issues/' + number + '/comments?' + query, opts)
  return items.map(item => ({
    id: item.id, author: item.user?.login, body: cap(item.body ?? '', 4000), createdAt: item.created_at, url: item.html_url,
  }))
}

export function prTool(runtime: ToolRuntime): ToolDefinitionLike {
  return {
    name: 'bgh_pr',
    description: 'List PRs via cursor, or read by number. Metadata and CI summary by default. Use page for checks, comments, files and reviews, cursor for threads.',
    parameters: parameters({
      repo: repoField, number: numberField, ...listFilters, base: textField,
      state: { type: 'string', enum: ['open', 'closed', 'merged', 'all'] },
      include: { type: 'array', items: { type: 'string', enum: ['metadata', 'files', 'patches', 'diff', 'checks', 'reviews', 'threads', 'comments'] } },
    }),
    output: OUTPUT,
    timeoutMs: 90_000,
    async execute(args, exec) {
      const auth = await requireAuth(runtime, exec)
      if (!auth.ok) return auth.error
      const resolution = await resolveRepo(runtime, exec, args.repo)
      if (!resolution.ok) return resolution.error
      const { repo } = resolution
      const opts = options(runtime, exec.signal)
      if (args.action === 'list') return listItems('pr', repo, args, opts)
      const number = optionalInt(args, 'number', 0, Number.MAX_SAFE_INTEGER)
      if (!number) return err('bad-args', 'Provide a pull request number or use action=list.')
      const include = new Set((args.include ?? []) as string[])
      const page = pagination(args)
      const pr = await ghJson<PrView>(['pr', 'view', String(number), '-R', repo, '--json', PR_FIELDS], opts)
      const expected = webBase(opts.host) + '/' + repo + '/pull/' + number
      if (pr?.number !== number || typeof pr.url !== 'string' || pr.url.toLowerCase() !== expected.toLowerCase()) {
        return err('conflict', 'Could not verify the repository or pull request number. Reopen the intended target.')
      }
      const result: Args = { status: 'ok', repo, pullRequest: snapshot(pr) }
      const next: string[] = []
      if (include.has('checks')) {
        const rollup = pr.statusCheckRollup ?? []
        const checks = page.slice(rollup)
        result.checks = checks.map(check => ({
          name: check.name || check.context, state: check.conclusion || check.state || check.status,
          link: check.detailsUrl || check.targetUrl,
        }))
        if (page.meta(checks.length, rollup.length).nextPage) next.push('checks')
      }
      if (include.has('files') || include.has('patches')) {
        // The Pulls API exposes at most 3,000 files, even when changedFiles reports more.
        const offset = (page.page - 1) * page.limit
        const rows = offset >= FILES_LIMIT ? [] : await ghApi<Array<{ filename: string; status: string; additions: number; deletions: number; patch?: string }>>(
          'repos/' + repo + '/pulls/' + number + '/files?' + page.query, opts)
        const files = rows.slice(0, FILES_LIMIT - offset)
        let budget = runtime.config.maxDiffChars
        if (include.has('patches')) result.patchesTruncated = false
        result.files = files.map(file => {
          if (include.has('patches') && file.patch && file.patch.length > budget) result.patchesTruncated = true
          const patch = include.has('patches') && file.patch && budget > 0 ? cap(file.patch, budget) : undefined
          if (patch) budget -= patch.length
          return { path: file.filename, status: file.status, additions: file.additions, deletions: file.deletions, patch }
        })
        const total = pr.changedFiles ?? FILES_LIMIT
        if (total > FILES_LIMIT || (pr.changedFiles != null && files.length < page.limit && offset + files.length < total)) result.incomplete = true
        if (files.length === page.limit && offset + files.length < Math.min(total, FILES_LIMIT)) next.push('files')
      }
      if (include.has('diff')) {
        const diff = await runGh(['pr', 'diff', String(number), '-R', repo], opts)
        if (diff.code !== 0) throw ghFailure(diff)
        result.diff = cap(diff.stdout, runtime.config.maxDiffChars)
        result.diffTruncated = diff.stdout.length > runtime.config.maxDiffChars
      }
      if (include.has('reviews')) {
        const reviews = await ghApi<Array<{ id: number; user?: { login: string }; state: string; body: string; submitted_at: string }>>(
          'repos/' + repo + '/pulls/' + number + '/reviews?' + page.query, opts)
        result.reviews = reviews.map(review => ({
          id: review.id, author: review.user?.login, state: review.state, body: cap(review.body ?? '', 4000), submittedAt: review.submitted_at,
        }))
        if (page.meta(reviews.length).nextPage) next.push('reviews')
      }
      if (include.has('threads')) Object.assign(result, await threads(repo, number, args, opts))
      if (include.has('comments')) {
        const items = await comments(repo, number, page.query, opts)
        result.comments = items
        if (page.meta(items.length).nextPage) next.push('comments')
      }
      if (next.length) Object.assign(result, { nextPage: page.page + 1, continueSections: next })
      return result
    },
  }
}

export function issueTool(runtime: ToolRuntime): ToolDefinitionLike {
  return {
    name: 'bgh_issue',
    description: 'List issues via cursor, or read one by number including a page of comments. Set includeComments=false for only the issue.',
    parameters: parameters({
      repo: repoField, number: numberField, ...listFilters,
      state: { type: 'string', enum: ['open', 'closed', 'all'] }, includeComments: { type: 'boolean' },
    }),
    output: OUTPUT,
    timeoutMs: 60_000,
    async execute(args, exec) {
      const auth = await requireAuth(runtime, exec)
      if (!auth.ok) return auth.error
      const resolution = await resolveRepo(runtime, exec, args.repo)
      if (!resolution.ok) return resolution.error
      const { repo } = resolution
      const opts = options(runtime, exec.signal)
      if (args.action === 'list') return listItems('issue', repo, args, opts)
      const number = optionalInt(args, 'number', 0, Number.MAX_SAFE_INTEGER)
      if (!number) return err('bad-args', 'Provide an issue number or use action=list.')
      const item = await readTarget<{
        title: string; body?: string
        user?: { login: string }; labels: Array<{ name: string }>; assignees: Array<{ login: string }>
        html_url: string; created_at: string; comments: number
      }>('issue', { repo, number }, opts)
      const issue = {
        number: item.number, title: item.title, state: item.state, author: item.user?.login, body: cap(item.body ?? '', runtime.config.maxReadChars),
        labels: (item.labels ?? []).map(label => label.name), assignees: (item.assignees ?? []).map(user => user.login),
        url: item.html_url, createdAt: item.created_at, updatedAt: item.updated_at, commentCount: item.comments,
      }
      if (args.includeComments === false) return { status: 'ok', repo, issue }
      const page = pagination(args)
      const entries = item.comments === 0 ? [] : await comments(repo, number, page.query, opts)
      return { status: 'ok', repo, issue, comments: entries, ...page.meta(entries.length, item.comments) }
    },
  }
}

function pick(args: Args, keys: string[]) {
  return Object.fromEntries(keys.filter(key => args[key] !== undefined).map(key => [key, args[key]]))
}

interface Created {
  number: number
  html_url: string
  state: string
  draft?: boolean
  labels?: Array<{ name: string }>
  assignees?: Array<{ login: string }>
}

/** GitHub may silently omit assignments when the account lacks triage permission. */
function ignoredAssignments(args: Args, item: Created): string[] {
  function match(wanted: string[], actual: string[]) {
    const names = new Set(actual.map(name => name.toLowerCase()))
    return names.size === wanted.length && wanted.every(name => names.has(name.toLowerCase()))
  }
  const ignored: string[] = []
  if (Array.isArray(args.labels) && !match(args.labels, (item.labels ?? []).map(row => row.name))) ignored.push('labels')
  if (Array.isArray(args.assignees) && !match(args.assignees, (item.assignees ?? []).map(row => row.login))) ignored.push('assignees')
  return ignored
}

function uncertain() {
  return err('unknown-result', 'GitHub did not confirm the requested change.', 'Check the remote state before retrying.')
}

async function staleEdit(kind: 'issue' | 'pr', args: Args, opts: GhOptions): Promise<boolean> {
  const latest = await readTarget(kind, args, opts)
  return latest.updated_at !== args.updatedAt
}

export function prCreateTool(runtime: ToolRuntime): ToolDefinitionLike {
  return {
    name: 'bgh_pr_create',
    description: 'Open a PR from a pushed branch. Defaults to the workspace head and repo default base. Supports draft PRs.',
    parameters: parameters({
      repo: repoField, title: textField, body: textField, head: textField, base: textField, draft: { type: 'boolean' },
    }, ['title']),
    output: OUTPUT,
    timeoutMs: 60_000,
    async execute(args, exec) {
      const created = await ghApi<Created>('repos/' + String(args.repo) + '/pulls', {
        ...options(runtime, exec.signal), method: 'POST', body: pick(args, ['title', 'body', 'head', 'base', 'draft']),
      })
      if (!Number.isSafeInteger(created?.number) || created.number < 1) return uncertain()
      return {
        status: 'ok', repo: args.repo, number: created.number, state: created.state, url: created.html_url,
        draft: created.draft, head: args.head, base: args.base,
      }
    },
  }
}

export function prUpdateTool(runtime: ToolRuntime): ToolDefinitionLike {
  return {
    name: 'bgh_pr_update',
    description: 'Edit a PR, open/close it, set draft state, request reviewers or add labels.',
    parameters: parameters({
      repo: repoField, number: numberField, title: textField, body: textField, base: textField,
      state: stateField, draft: { type: 'boolean' }, reviewers: listField, labels: listField, expectedUpdatedAt: expectedEdit,
    }, ['number']),
    output: OUTPUT,
    timeoutMs: 60_000,
    async execute(args, exec) {
      const opts = options(runtime, exec.signal)
      const { repo, number } = args
      const path = 'repos/' + String(repo) + '/pulls/' + String(number)
      if (await staleEdit('pr', args, opts)) return err('conflict', 'The PR changed after approval. Inspect it before editing.')
      const patch = pick(args, ['title', 'body', 'base', 'state'])
      if (Object.keys(patch).length) {
        const item = await ghApi<Created>(path, { ...opts, method: 'PATCH', body: patch })
        if (item?.number !== number) return uncertain()
      }
      if (typeof args.draft === 'boolean') {
        const mutation = args.draft
          ? 'mutation($id:ID!){convertPullRequestToDraft(input:{pullRequestId:$id}){pullRequest{isDraft}}}'
          : 'mutation($id:ID!){markPullRequestReadyForReview(input:{pullRequestId:$id}){pullRequest{isDraft}}}'
        const data = await ghGraphql<Record<string, { pullRequest?: { isDraft?: boolean } }>>(mutation, { id: args.nodeId }, opts)
        const updated = args.draft ? data.convertPullRequestToDraft : data.markPullRequestReadyForReview
        if (updated?.pullRequest?.isDraft !== args.draft) return uncertain()
      }
      if (args.reviewers) {
        await ghApi(path + '/requested_reviewers', { ...opts, method: 'POST', body: { reviewers: args.reviewers } })
      }
      if (args.labels) {
        await ghApi('repos/' + String(repo) + '/issues/' + String(number) + '/labels',
          { ...opts, method: 'POST', body: { labels: args.labels } })
      }
      return {
        status: 'ok', repo, number, url: webBase(opts.host) + '/' + String(repo) + '/pull/' + String(number),
        changed: Object.keys(pick(args, ['title', 'body', 'base', 'state', 'draft', 'reviewers', 'labels'])),
      }
    },
  }
}

/** One inline review comment attached to a review. */
export interface ReviewCommentInput {
  path: string
  body: string
  line: number
  side: 'LEFT' | 'RIGHT'
  startLine?: number
}

/** Outcome of validating the `comments` argument. */
export type ReviewCommentsResult = { ok: true; comments: ReviewCommentInput[] } | { ok: false; error: ToolErrorValue }

/**
 * Validate the inline `comments` argument of `bgh_pr_review`.
 *
 * The GitHub review endpoint takes inline comments as `{ path, body, line, side }`
 * entries on the same request, so one call produces a review with all of them.
 * @param raw - the raw argument value.
 * @returns normalized comments, or a canonical error value.
 */
export function parseReviewComments(raw: unknown): ReviewCommentsResult {
  if (raw === undefined || raw === null) return { ok: true, comments: [] }
  if (!Array.isArray(raw)) return { ok: false, error: err('bad-args', '`comments` must be an array of inline review comments') }
  const comments: ReviewCommentInput[] = []
  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null) {
      return { ok: false, error: err('bad-args', 'every inline comment must be an object with `path`, `line`, and `body`') }
    }
    const record = entry as Record<string, unknown>
    const path = typeof record.path === 'string' ? record.path : ''
    const body = typeof record.body === 'string' ? record.body : ''
    const line = record.line
    if (!isRepoPath(path)) return { ok: false, error: err('bad-args', 'every inline comment needs a non-empty `path`') }
    if (!body.trim()) return { ok: false, error: err('bad-args', `inline comment on "${path}" needs a non-empty \`body\``) }
    if (typeof line !== 'number' || !Number.isSafeInteger(line) || line < 1) {
      return { ok: false, error: err('bad-args', `inline comment on "${path}" needs a positive integer \`line\``) }
    }
    if (record.side !== undefined && record.side !== 'LEFT' && record.side !== 'RIGHT') return { ok: false, error: err('bad-args', 'Invalid review side.') }
    const side: 'LEFT' | 'RIGHT' = record.side === 'LEFT' ? 'LEFT' : 'RIGHT'
    const startLine = record.startLine
    if (startLine !== undefined && (typeof startLine !== 'number' || !Number.isSafeInteger(startLine) || startLine < 1 || startLine > line)) {
      return { ok: false, error: err('bad-args', `inline comment on "${path}" needs \`startLine\` between 1 and \`line\``) }
    }
    comments.push({ path, body, line, side, ...typeof startLine === 'number' && startLine < line ? { startLine } : {} })
  }
  return { ok: true, comments }
}

/** Retargeting a PR can change the entire diff while preserving the head SHA. */
export async function readRevision(args: Args, opts: GhOptions, merge: boolean) {
  const pr = await readTarget<{
    head?: { label?: string; repo?: { full_name: string } | null }; user?: { login: string }
  }>('pr', args, opts)
  if (merge && !canMerge(pr)) throw new GhError('conflict', 'Merge blocked. Check the PR state, branch rules, reviews and checks.')
  const { sha, ref, label, repo } = pr.head ?? {}
  const base = pr.base?.ref
  const mergeStatus = merge ? (pr.mergeable_state ?? 'unknown').toLowerCase() : undefined
  const fork = typeof label === 'string' && typeof ref === 'string' && label.endsWith(':' + ref)
    && isLogin(label.slice(0, -ref.length - 1))
  if (pr.state !== 'open' || pr.merged || typeof sha !== 'string' || !/^[a-f0-9]{40}$/u.test(sha)
    || typeof ref !== 'string' || !isBranch(ref) || typeof base !== 'string' || !isBranch(base)
    || (repo != null && !isRepository(repo.full_name)) || (label != null && label !== ref && !fork)
    || (pr.user != null && !isLogin(pr.user.login))
    || (mergeStatus !== undefined && !/^[a-z_]{1,40}$/u.test(mergeStatus))) {
    throw new GhError('conflict', 'Could not verify the open PR and its source and target branches.')
  }
  const revision = {
    nodeId: pr.node_id, headSha: sha, head: label ?? ref, headRepo: repo?.full_name, base,
    author: pr.user?.login.toLowerCase(), mergeStatus,
  }
  if (args.headSha !== undefined && Object.entries(revision).some(([key, value]) => args[key] !== value)) {
    throw new GhError('conflict', 'The PR or its merge status changed after approval. Inspect the current comparison first.')
  }
  return revision
}

export function prReviewTool(runtime: ToolRuntime): ToolDefinitionLike {
  return {
    name: 'bgh_pr_review',
    description: 'Review a PR with optional line comments. Both comment and request-changes require a top-level body. Thread actions take threadId. reply-thread also requires body.',
    parameters: parameters({
      repo: repoField, number: numberField, expectedHeadSha: expectedHead, expectedBase, body: textField, threadId: textField,
      action: { type: 'string', enum: ['approve', 'comment', 'request-changes', 'resolve-thread', 'unresolve-thread', 'reply-thread'] },
      comments: {
        type: 'array',
        items: parameters({
          path: textField, line: numberField, startLine: numberField, body: textField,
          side: { type: 'string', enum: ['LEFT', 'RIGHT'] },
        }, ['path', 'line', 'body']),
      },
    }, ['number', 'action']),
    output: OUTPUT,
    timeoutMs: 60_000,
    async execute(args, exec) {
      const opts = options(runtime, exec.signal)
      const { repo, number, action, threadId } = args
      if (action === 'reply-thread') {
        await verifyThreadTarget(args, opts)
        const result = await ghGraphql<{ addPullRequestReviewThreadReply?: { comment?: { id?: string } } }>(
          'mutation($id:ID!,$body:String!){addPullRequestReviewThreadReply(input:{pullRequestReviewThreadId:$id,body:$body}){comment{id}}}',
          { id: threadId, body: args.body }, opts)
        const commentId = result.addPullRequestReviewThreadReply?.comment?.id
        return commentId ? { status: 'ok', repo, number, action, threadId, commentId } : uncertain()
      }
      if (action === 'resolve-thread' || action === 'unresolve-thread') {
        await verifyThreadTarget(args, opts)
        const mutation = action === 'resolve-thread'
          ? 'mutation($id:ID!){resolveReviewThread(input:{threadId:$id}){thread{isResolved}}}'
          : 'mutation($id:ID!){unresolveReviewThread(input:{threadId:$id}){thread{isResolved}}}'
        const data = await ghGraphql<Record<string, { thread?: { isResolved?: boolean } }>>(mutation, { id: threadId }, opts)
        const updated = action === 'resolve-thread' ? data.resolveReviewThread : data.unresolveReviewThread
        if (updated?.thread?.isResolved !== (action === 'resolve-thread')) return uncertain()
        return { status: 'ok', repo, number, action, threadId, resolved: action === 'resolve-thread' }
      }
      const parsed = parseReviewComments(args.comments)
      if (!parsed.ok) return parsed.error
      const notes = parsed.comments.map(({ startLine, ...note }) => ({
        ...note, ...startLine ? { start_line: startLine, start_side: note.side } : {},
      }))
      const event = action === 'approve' ? 'APPROVE' : action === 'request-changes' ? 'REQUEST_CHANGES' : 'COMMENT'
      await readRevision(args, opts, false)
      const review = await ghApi<{ id: number; state: string; html_url: string }>(
        'repos/' + String(repo) + '/pulls/' + String(number) + '/reviews', {
          ...opts, method: 'POST',
          body: { event, commit_id: args.headSha, ...pick(args, ['body']), ...notes.length ? { comments: notes } : {} },
        })
      if (!review?.id) return uncertain()
      return { status: 'ok', repo, number, action, reviewId: review.id, state: review.state, url: review.html_url, inlineComments: notes.length }
    },
  }
}

export function prCommentTool(runtime: ToolRuntime): ToolDefinitionLike {
  return {
    name: 'bgh_pr_comment',
    description: 'Add a PR conversation comment. Use bgh_pr_review for inline comments.',
    parameters: parameters({ repo: repoField, number: numberField, body: textField }, ['number', 'body']),
    output: OUTPUT,
    timeoutMs: 60_000,
    async execute(args, exec) {
      const { repo, number } = args
      await readTarget('pr', args, options(runtime, exec.signal))
      const result = await ghApi<{ id: number; html_url: string }>('repos/' + String(repo) + '/issues/' + String(number) + '/comments',
        { ...options(runtime, exec.signal), method: 'POST', body: { body: args.body } })
      if (!result?.id) return uncertain()
      return { status: 'ok', repo, number, commentId: result.id, url: result.html_url }
    },
  }
}

export function prMergeTool(runtime: ToolRuntime): ToolDefinitionLike {
  return {
    name: 'bgh_pr_merge',
    description: 'Merge the approved PR head with squash (default), merge or rebase. Repository settings may automatically delete the source branch.',
    parameters: parameters({
      repo: repoField, number: numberField, expectedHeadSha: expectedHead, expectedBase,
      method: { type: 'string', enum: ['merge', 'squash', 'rebase'] },
      deleteBranch: { type: 'boolean', description: 'Legacy option. Must be omitted or false.' },
    }, ['number']),
    output: OUTPUT,
    timeoutMs: 60_000,
    async execute(args, exec) {
      const opts = options(runtime, exec.signal)
      const { repo, number, headSha } = args
      const path = 'repos/' + String(repo) + '/pulls/' + String(number)
      await readRevision(args, opts, true)
      const method = args.method ?? 'squash'
      const result = await ghApi<{ merged?: boolean; sha?: string }>(path + '/merge',
        { ...opts, method: 'PUT', body: { merge_method: method, sha: headSha } })
      if (!result.merged) return err('not-merged', 'GitHub did not merge this PR. Inspect the current status before retrying.')
      return {
        status: 'ok', repo, number, method, sha: result.sha, merged: true, branchDeletionRequested: false,
        branchPolicy: 'GitHub repository settings may automatically delete the source branch.',
        url: webBase(opts.host) + '/' + String(repo) + '/pull/' + String(number),
      }
    },
  }
}

export function issueCreateTool(runtime: ToolRuntime): ToolDefinitionLike {
  return {
    name: 'bgh_issue_create',
    description: 'Create an issue with optional Markdown body, labels and assignees.',
    parameters: parameters({
      repo: repoField, title: textField, body: textField, labels: listField, assignees: listField,
    }, ['title']),
    output: OUTPUT,
    timeoutMs: 60_000,
    async execute(args, exec) {
      const item = await ghApi<Created>('repos/' + String(args.repo) + '/issues', {
        ...options(runtime, exec.signal), method: 'POST', body: pick(args, ['title', 'body', 'labels', 'assignees']),
      })
      if (!Number.isSafeInteger(item?.number) || item.number < 1) return uncertain()
      return { status: 'ok', repo: args.repo, number: item.number, url: item.html_url, state: item.state, ignored: ignoredAssignments(args, item) }
    },
  }
}

export function issueUpdateTool(runtime: ToolRuntime): ToolDefinitionLike {
  return {
    name: 'bgh_issue_update',
    description: 'Edit, close or reopen an issue. Add/remove labels, replace assignees ([] clears them), or add a comment.',
    parameters: parameters({
      repo: repoField, number: numberField, title: textField, body: textField, state: stateField,
      addLabels: listField, removeLabels: listField, assignees: listField, comment: textField, expectedUpdatedAt: expectedEdit,
    }, ['number']),
    output: OUTPUT,
    timeoutMs: 60_000,
    async execute(args, exec) {
      const { repo, number } = args
      const opts = options(runtime, exec.signal)
      const path = 'repos/' + String(repo) + '/issues/' + String(number)
      if (await staleEdit('issue', args, opts)) return err('conflict', 'The issue changed after approval. Inspect it before editing.')
      const patch = pick(args, ['title', 'body', 'state', 'assignees'])
      const ignored: string[] = []
      if (Object.keys(patch).length) {
        const item = await ghApi<Created>(path, { ...opts, method: 'PATCH', body: patch })
        if (item?.number !== number) return uncertain()
        ignored.push(...ignoredAssignments(args, item))
      }
      if (args.addLabels) await ghApi(path + '/labels', { ...opts, method: 'POST', body: { labels: args.addLabels } })
      for (const label of (args.removeLabels ?? []) as string[]) {
        await ghApi(path + '/labels/' + encodeURIComponent(label), { ...opts, method: 'DELETE' })
      }
      const comment = args.comment
        ? await ghApi<{ id: number; html_url: string }>(path + '/comments', { ...opts, method: 'POST', body: { body: args.comment } })
        : null
      if (args.comment && !comment?.id) return uncertain()
      return {
        status: 'ok', repo, number, ignored, commentId: comment?.id,
        url: comment?.html_url ?? webBase(opts.host) + '/' + String(repo) + '/issues/' + String(number),
        changed: Object.keys(pick(args, ['title', 'body', 'state', 'assignees', 'addLabels', 'removeLabels', 'comment'])).filter(key => !ignored.includes(key)),
      }
    },
  }
}
