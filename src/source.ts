/** GitHub code browser. After resolving the branch, only immutable object IDs cross the API boundary. */
import type { ReadRequest, ReadResults, SourceEntry, SourceFile } from './contracts.js'
import { GhError, redact } from './gh.js'
import { isBranch } from './git.js'
import { commit, count, isSha, malformed, row, rows, text } from './projections.js'

type SourceOp = 'source' | 'tree' | 'blob' | 'readme'
type Data = Record<string, unknown>

function filename(value: unknown) {
  const name = text(value)
  if (!name || name === '.' || name === '..' || name.length > 1024
    || /[\p{Cc}\p{Cf}\p{Cs}\\/]/u.test(name)) malformed()
  return name
}

function entry(item: Data): SourceEntry {
  const { type, sha, mode } = item
  if (!isSha(sha)) malformed()
  const kind = type === 'tree' ? 'folder' : type === 'commit' ? 'submodule'
    : type === 'blob' ? mode === '120000' ? 'symlink' : 'file' : malformed()
  return { name: filename(item.path), kind, sha, size: item.size == null ? undefined : count(item.size) }
}

function file(data: Data, limit: number): SourceFile {
  const unavailable = { content: null, truncated: false }
  if (count(data.size) > 1_048_576 || data.encoding !== 'base64') return unavailable
  const encoded = text(data.content).replace(/\s/gu, '')
  if (!/^[a-z0-9+/]*={0,2}$/iu.test(encoded)) malformed()
  const bytes = Buffer.from(encoded, 'base64')
  if (bytes.length !== data.size) malformed()
  if (bytes.includes(0)) return unavailable
  let raw: string
  try { raw = new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
  catch { return unavailable }
  const clean = redact(raw).replace(/[\u202a-\u202e\u2066-\u2069]/gu, '\ufffd')
  const end = /[\uD800-\uDBFF]/u.test(clean[limit - 1] ?? '') ? limit - 1 : limit
  return { content: clean.slice(0, end), truncated: clean !== raw || clean.length > end }
}

export async function readSource(
  request: Extract<ReadRequest, { op: SourceOp }>,
  get: (path: string) => Promise<unknown>, limit = 40_000,
): Promise<ReadResults[SourceOp]> {
  const base = 'repos/' + request.repo
  if (request.op === 'source') {
    const repo = row(await get(base))
    if (text(repo.full_name).toLowerCase() !== request.repo.toLowerCase()) malformed()
    const branch = request.branch ?? text(repo.default_branch)
    if (!isBranch(branch)) malformed()
    const info = { branch, description: text(repo.description ?? '').slice(0, 512) }
    let history: Data[]
    try { history = rows(await get(base + '/commits?sha=' + encodeURIComponent('refs/heads/' + branch) + '&per_page=1')) }
    catch (error) {
      if (error instanceof GhError && error.code === 'conflict' && !request.branch) return { ...info, head: null }
      throw error
    }
    if (!history.length) return { ...info, head: null }
    const tree = row(row(history[0]!.commit).tree).sha
    if (!isSha(tree)) malformed()
    return { ...info, head: { ...commit(history[0]!), tree } }
  }
  if (request.op === 'readme') {
    try {
      const data = row(await get(base + '/readme?ref=' + request.sha))
      if (data.type !== 'file' || data.submodule_git_url) return null
      return { ...file(data, limit), name: filename(data.name) }
    } catch (error) {
      if (error instanceof GhError && error.code === 'not-found') return null
      throw error
    }
  }
  const object = row(await get(base + '/git/' + (request.op === 'tree' ? 'trees/' : 'blobs/') + request.sha))
  if (object.sha !== request.sha) malformed()
  if (request.op === 'blob') return file(object, limit)
  const tree = rows(object.tree)
  const entries = tree.slice(0, 1000).map(entry)
  entries.sort((a, b) => Number(b.kind === 'folder') - Number(a.kind === 'folder') || a.name.localeCompare(b.name))
  return { entries, truncated: object.truncated === true || tree.length > entries.length }
}
