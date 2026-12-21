/** Decode GitHub responses at the boundary. Only the fields used by the panel cross it. */
import type { Change, Check, Detail, Entry, Kind, Note, Repository, Target } from './contracts.js'
import { GhError, isLogin, isRepository, redact } from './gh.js'

type Row = Record<string, unknown>

export function malformed(): never {
  throw new GhError('gh-bad-json', 'GitHub returned incomplete or unexpected data.')
}

export function row(value: unknown): Row {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) malformed()
  return value as Row
}

export function rows(value: unknown): Row[] {
  if (!Array.isArray(value)) malformed()
  return value.map(row)
}

function text(value: unknown): string {
  if (typeof value !== 'string') malformed()
  return value
}

export function count(value: unknown, min = 0): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min) malformed()
  return value
}

function excerpt(raw: unknown, limit: number) {
  const value = raw == null ? '' : text(raw)
  // Don't save a redacted response over the full original, even if it fits.
  const truncated = value.length > limit || value.includes('[REDACTED]')
  const end = value.length > limit && /[\uD800-\uDBFF]/u.test(value[limit - 1]!) ? limit - 1 : limit
  return { body: value.slice(0, end), truncated }
}

export function repository(data: Row): Repository {
  const name = text(data.full_name)
  if (!isRepository(name) || typeof data.private !== 'boolean') malformed()
  return {
    name, private: data.private,
    description: text(data.description ?? '').slice(0, 512),
    defaultBranch: text(data.default_branch ?? ''),
  }
}

export function label(data: Row): string {
  return text(data.name)
}

export function login(data: Row): string {
  const name = text(data.login)
  if (!isLogin(name)) malformed()
  return name
}

function author(data: Row): string {
  return data.user == null ? '' : login(row(data.user))
}

function ensureRepository(value: unknown, expected: string) {
  if (value !== undefined && text(value).toLowerCase() !== expected.toLowerCase()) {
    throw new GhError('conflict', 'The repository changed. Select the repository again before continuing.')
  }
}

/** Search and issue responses represent PRs via a nested pull_request object. */
export function entry(data: Row, target: { repo: string; kind: Kind }, detail = false): Entry {
  const pull = data.pull_request == null ? null : row(data.pull_request)
  if (!detail || target.kind === 'issue') {
    if ((target.kind === 'pr') !== Boolean(pull)) {
      throw new GhError('not-found', 'The item is not of the requested type.')
    }
    if (data.repository_url != null) {
      const name = /\/repos\/([^/]+\/[^/]+)$/u.exec(text(data.repository_url))?.[1]
      ensureRepository(name ?? '', target.repo)
    }
  }
  if (data.state !== 'open' && data.state !== 'closed') malformed()
  const merged = target.kind === 'pr' && (data.merged === true || data.merged_at != null || pull?.merged_at != null)
  const labels = data.labels ?? []
  if (!Array.isArray(labels)) malformed()
  return {
    number: count(data.number, 1), title: text(data.title), author: author(data),
    state: merged ? 'merged' : data.state,
    updatedAt: text(data.updated_at), comments: count(data.comments ?? 0),
    labels: labels.map(item => typeof item === 'string' ? item : label(row(item))),
    assignees: rows(data.assignees ?? []).map(login),
    draft: target.kind === 'pr' && data.draft === true,
  }
}

export function detail(data: Row, target: Target): Detail {
  const item = entry(data, target, true)
  if (item.number !== target.number || !Object.hasOwn(data, 'body')) malformed()
  const result: Detail = {
    ...item, ...excerpt(data.body, 65_536), createdAt: text(data.created_at),
  }
  if (target.kind === 'pr') {
    const base = row(data.base), head = row(data.head)
    if (base.repo != null) ensureRepository(row(base.repo).full_name, target.repo)
    const sha = text(head.sha)
    if (!/^(?:[a-f\d]{40}|[a-f\d]{64})$/iu.test(sha)) malformed()
    result.pull = {
      sha, base: text(base.ref), head: text(head.label || head.ref),
      additions: count(data.additions), deletions: count(data.deletions), files: count(data.changed_files),
      mergeable: typeof data.mergeable === 'boolean' ? data.mergeable : null,
      mergeStatus: text(data.mergeable_state ?? 'unknown'),
    }
  }
  return result
}

export function note(data: Row): Note {
  // Reviews have submitted_at; issue comments and diff comments have created_at.
  const result: Note = {
    id: count(data.id, 1), author: author(data), ...excerpt(data.body, 16_384),
    createdAt: text(data.submitted_at ?? data.created_at ?? ''),
  }
  if (data.state != null) result.state = text(data.state)
  if (data.path != null) result.path = text(data.path)
  const line = data.line ?? data.original_line
  if (line != null) result.line = count(line, 1)
  return result
}

export function change(data: Row): Change {
  const { body, truncated } = excerpt(data.patch, 60_000)
  const result: Change = {
    path: text(data.filename), status: text(data.status),
    additions: count(data.additions), deletions: count(data.deletions),
    patch: data.patch == null ? null : body, truncated,
  }
  if (data.previous_filename != null) result.previous = text(data.previous_filename)
  return result
}

function checkLink(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || raw.length > 2048 || !/^https:\/\//iu.test(raw)
    || /[\s\\\p{Cc}\p{Cf}]/u.test(raw) || redact(raw) !== raw || raw.includes('[REDACTED]')) return
  try {
    const url = new URL(raw)
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href
  } catch { /* A broken third-party CI link should not hide the check itself. */ }
}

export function check(data: Row): Check {
  const bucket = data.bucket
  const result: Check = {
    name: redact(text(data.name)), workflow: redact(text(data.workflow ?? '')), state: redact(text(data.state)),
    bucket: bucket === 'pass' || bucket === 'fail' || bucket === 'pending' || bucket === 'skipping' || bucket === 'cancel'
      ? bucket : 'unknown',
  }
  const link = checkLink(data.link)
  if (link) result.link = link
  return result
}
