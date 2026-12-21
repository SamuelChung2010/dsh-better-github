import type { Target, Detail, Check, Note } from '../src/contracts'
import type { Translate } from './locales'

export type Source = { note: Note } | { checks: Check[] } | { description: true; comments?: Note[] }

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
function runId(host: string, repo: string, link?: string): string | undefined {
  const prefix = `https://${host}/${repo}/actions/runs/`
  if (!link || !link.toLowerCase().startsWith(prefix.toLowerCase())) return
  const id = /^([1-9]\d{0,15})(?:\/(?:job|attempts)\/[1-9]\d*)?\/?(?:[?#].*)?$/u.exec(link.slice(prefix.length))?.[1]
  if (id && Number.isSafeInteger(Number(id))) return 'runId=' + id
}

export function makeDraft(t: Translate, host: string, target: Target, item: Detail, source: Source): string {
  const task = 'checks' in source ? 'taskCheck'
    : 'note' in source ? (target.kind === 'pr' && (source.note.path || source.note.state) ? 'taskNote' : 'taskComment')
    : target.kind === 'pr' ? 'taskPr' : 'taskIssue'
  const lines = [
    // DSH uses the first line as a provisional title. Keep parallel tasks distinct.
    (target.kind === 'pr' ? 'PR' : t('oneIssue')) + ' #' + target.number + ' · ' + target.repo,
    t(task), objectUrl(host, target),
    ...(item.pull ? [t('revision') + ' ' + item.pull.sha] : []),
    '', t('safety'), quote(item.title, 240),
  ]
  if ('note' in source) {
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
