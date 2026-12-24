import type { Target, Detail, Job, Commit, Change, Thread, Check, Note } from '../src/contracts'
import type { Translate } from './locales'

export interface Destination { host: string; target: Target }

/** Parse only a canonical GitHub object, never an arbitrary navigation address. */
export function destination(url: string): Destination | undefined {
  if (url.length > 510 || /gh[pousr]_|github_pat_/iu.test(url)) return
  const match = /^https:\/\/([a-z0-9.-]{1,253})\/([a-z\d][a-z\d_-]{0,99})\/([a-z\d_.-]{1,100})\/(issues|pull)\/([1-9]\d{0,9})$/iu.exec(url)
  if (!match) return
  const [, host, owner, name, type, raw] = match
  if (!host || !name || !type || name === '.' || name === '..' || Number(raw) > 2147483647) return
  if (!host.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/iu.test(label))) return
  return { host: host.toLowerCase(), target: { repo: owner + '/' + name, kind: type.toLowerCase() === 'pull' ? 'pr' : 'issue', number: Number(raw) } }
}

export type Source = { base: string; commits: Commit[]; files: Change[]; threads: Thread[] } | { thread: Thread } | { note: Note } | { checks: Check[] } | { description: true; comments?: Note[] }

export function objectUrl(host: string, target: Target): string {
  return `https://${host}/${target.repo}/${target.kind === 'pr' ? 'pull' : 'issues'}/${target.number}`
}

function limit(text: string, max: number): string {
  if (text.length <= max) return text
  return text.slice(0, max - 1).replace(/\n>?$|[\uD800-\uDBFF]$/u, '') + '…'
}

// This is quoted plain text, never HTML. Strip hidden comments and embeds without
// treating TypeScript generics, comparisons, etc. as arbitrary HTML tags.
function visible(raw: string): string {
  return raw
    .replace(/\r\n?|[\u0085\u2028\u2029]/gu, '\n')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\uE100-\uE11D\uFFFC\p{Cf}]/gu, '')
    .replace(/<!--[\s\S]*?(?:-->|$)/gu, '')
    .replace(/<(script|style|iframe|template)(?=[\s>])[^<>]*>[\s\S]*?(<\/\1\s*>|$)/giu,
      (match, _, closing) => closing ? '' : match)
    .replace(/<(?:img|source|video|audio|embed|object|a)(?=\s)[^<>=]*=[^<>]*>|<\/a\s*>/giu, '')
    .replace(/!\[([^\[\]\n]*)\](?:\([^()\n]*\)|\[[^\[\]\n]*\])?/gu, '$1')
    .replace(/\n{3,}/gu, '\n\n').trim()
    // DSH expands session URIs before a model step, even inside blockquotes.
    // Standalone @ mentions can also resolve local paths. Keep both inert.
    .replace(/(dsh-(?:session|plugin)):/giu, '$1：')
    .replace(/(?<!\S)@(?=\S)/gu, '＠')
}

/** Count the quote prefixes too, so many short lines cannot consume the entire draft. */
function quote(raw: string, max: number, truncated = false): string {
  const text = visible(raw)
  return text ? limit('> ' + text.replaceAll('\n', '\n> ') + (truncated ? '…' : ''), max) : ''
}

/** The picker never sends a pasted URL or credentials as search keywords. */
export function issueLookup(host: string, repo: string, term: string, kind: Target['kind'] = 'issue'): { target?: Target; error?: 'badIssue' | 'badPr' | 'differentHost' } {
  if (/^(?:[a-z][a-z0-9+.-]*:|[/\\]{2})|:\/\/|gh[pousr]_|github_pat_/iu.test(term)) {
    const link = destination(term.replace(/\/$/u, ''))
    if (!link || link.target.kind !== kind) return { error: kind === 'issue' ? 'badIssue' : 'badPr' }
    return link.host === host.toLowerCase() ? { target: link.target } : { error: 'differentHost' }
  }
  if (/^#|^\d+$/u.test(term)) {
    const number = Number(term.replace(/^#/u, ''))
    if (!/^#?[1-9]\d{0,9}$/u.test(term) || number > 2147483647) return { error: kind === 'issue' ? 'badIssue' : 'badPr' }
    if (repo) return { target: { repo, number, kind } }
  }
  return {}
}

/** DSH itself prefixes every line with "> " when it serializes an atomic quote. */
export function issueQuote(t: Translate, host: string, target: Target, item: Detail) {
  const url = objectUrl(host, target)
  const title = limit(visible(item.title).replace(/\s+/gu, ' '), 240)
  const excerpt = quote(item.body, 3000, item.truncated).replace(/^> ?/gmu, '')
  const pr = item.pull
  const context = pr && [
    t(item.state), item.draft && t('draft'), visible(pr.head + ' → ' + pr.base),
    pr.sha, '+' + pr.additions + ' −' + pr.deletions, t('files') + ' ' + pr.files,
  ].filter(Boolean).join(' · ')
  const body = [title, context, excerpt].filter(Boolean).join('\n\n')
  const label = (pr ? 'GitHub PR #' : 'GitHub #') + target.number
  return {
    text: [url, t('safety'), body].join('\n'),
    summary: { label, title: target.repo + ' #' + target.number, detail: url, body },
  }
}

function discussion(t: Translate, comments: Note[]): string[] {
  // Only use the visible, already fetched page(s). Keep their order and never imply completeness.
  const excerpts: string[] = []
  for (let i = comments.length - 1; i >= 0 && excerpts.length < 2; i--) {
    const note = comments[i]!
    if (note.state || note.path) continue
    const text = quote(note.body, 400, note.truncated)
    if (text) excerpts.unshift(note.author ? quote('@' + note.author, 110) + '\n' + text : text)
  }
  if (excerpts.length) excerpts.unshift('> ' + t('comments') + ' · ' + t('excerpt'))
  return excerpts
}

/** The checks API can also link to third-party CI. Never forward the URL or its query. */
export function runId(host: string, repo: string, link?: string): string | undefined {
  const prefix = `https://${host}/${repo}/actions/runs/`
  if (!link || !link.toLowerCase().startsWith(prefix.toLowerCase())) return
  const id = /^([1-9]\d{0,15})(?:\/(?:job|attempts)\/[1-9]\d*)?\/?(?:[?#].*)?$/u.exec(link.slice(prefix.length))?.[1]
  if (id && Number.isSafeInteger(Number(id))) return 'runId=' + id
}

export function makeDraft(t: Translate, host: string, target: Target, item: Detail, source: Source): string {
  const task = 'base' in source ? 'taskDelta' : 'thread' in source ? 'threadTask' : 'checks' in source ? 'taskCheck'
    : 'note' in source ? (target.kind === 'pr' && (source.note.path || source.note.state) ? 'taskNote' : 'taskComment')
    : target.kind === 'pr' ? 'taskPr' : 'taskIssue'
  const lines = [
    // DSH uses the first line as a provisional title. Keep parallel tasks distinct.
    (target.kind === 'pr' ? 'PR' : t('oneIssue')) + ' #' + target.number + ' · ' + target.repo,
    objectUrl(host, target), t(task),
    ...(item.pull ? [t('revision') + ' ' + item.pull.sha] : []),
    '', t('safety'), quote(item.title, 240),
  ]
  if ('base' in source) {
    lines.push(source.base + '...' + item.pull?.sha,
      quote(source.commits.map(c => c.sha.slice(0, 10) + ' ' + c.title).join('\n'), 850),
      quote(source.files.map(f => f.path).join('\n'), 850),
      quote(source.threads.map(r => [r.id, r.path, r.line, r.comments[0]?.body.slice(0, 200)].join(' ')).join('\n'), 1100))
  } else if ('thread' in source) {
    const thread = source.thread
    lines.push(quote('threadId=' + thread.id, 300),
      quote([thread.path, thread.line, t(thread.resolved ? 'resolved' : 'unresolved'), thread.outdated && t('outdated')].filter(Boolean).join(' · '), 400),
      quote(thread.patch, 800), ...thread.comments.map(c => quote(c.author + ' · ' + c.body, 800)))
  } else if ('note' in source) {
    const { path, line, body, author } = source.note
    lines.push(quote([author && '@' + author, path, line].filter(Boolean).join(' · '), 300),
      quote(body, 1600, source.note.truncated))
  } else if ('checks' in source) {
    const failures = source.checks.filter(c => c.bucket === 'fail')
    for (const check of failures.slice(0, 8)) {
      const fields = [runId(host, target.repo, check.link), check.workflow, check.name, check.state]
      lines.push(quote(fields.filter(Boolean).join(' / '), 124))
    }
    if (failures.length > 8) lines.push('> …')
  } else {
    if (item.body) lines.push(quote(item.body, 1800, item.truncated))
    if (source.comments?.length) lines.push(...discussion(t, source.comments))
  }
  return limit(lines.join('\n').trimEnd(), 4096)
}

export function logDraft(t: Translate, repo: string, run: number, job: Job, tail: string) {
  const failed = job.steps.filter(step => step.state === 'failure' || step.state === 'timed_out')
  if (!failed.length) return
  const lines = tail.split('\n')
  const timed = lines.filter(line => {
    const date = Date.parse(line.split(' ', 1)[0]!)
    return failed.some(s => date >= Date.parse(s.start) && date <= Date.parse(s.end) + 999)
  })
  const error = lines.findLastIndex(line => /##\[error\]|::error\b/iu.test(line))
  const excerpt = timed.length ? timed.slice(-12) : error >= 0 ? lines.slice(Math.max(0, error - 4), error + 3) : []
  return limit([
    'Actions · ' + repo + ' · runId=' + run + ' · jobId=' + job.id, t('logTask'), t('safety'),
    quote(job.name + ' / ' + failed.map(s => s.name).join(', '), 500),
    quote(excerpt.join('\n').slice(-1800), 2000),
  ].join('\n'), 4096)
}
