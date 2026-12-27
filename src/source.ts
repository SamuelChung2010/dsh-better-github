/** GitHub code browser. Pin all file and image reads to immutable objects. */
import type { ReadRequest, ReadResults, SourceEntry, SourceFile } from './contracts.js'
import { GhError, redact, type GhOptions, type ghGraphql } from './gh.js'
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

function decode(data: Data) {
  const encoded = text(data.content).replace(/\s/gu, '')
  const bytes = Buffer.from(encoded, 'base64')
  if (bytes.length !== data.size || bytes.toString('base64') !== encoded) malformed()
  return bytes
}

export function imagePath(path: unknown): path is string {
  return typeof path === 'string' && path.length <= 2048 && !/[\p{Cc}\p{Cf}\p{Cs}\\:]/u.test(path)
    && path.split('/').every(part => part && part !== '.' && part !== '..')
}

function imageType(bytes: Buffer) {
  const header = bytes.toString('latin1', 0, 12)
  if (/^GIF8[79]a/u.test(header)) return 'image/gif'
  if (header.startsWith('\x89PNG\r\n\x1a\n')) return 'image/png'
  if (header.startsWith('\xff\xd8\xff')) return 'image/jpeg'
  if (header.startsWith('RIFF') && header.endsWith('WEBP')) return 'image/webp'
  const prefix = bytes.toString('utf8', 0, 4096).replace(/<!--[\s\S]*?-->/gu, '')
  if (/^\s*(?:<\?xml[^>]*>\s*)?<svg(?:\s|>)/u.test(prefix)) return 'image/svg+xml'
}

const imageQuery = 'query($owner:String!,$name:String!,$expression:String!){repository(owner:$owner,name:$name){object(expression:$expression){... on Blob{oid byteSize}}}}'

export async function readImage(
  request: Extract<ReadRequest, { op: 'image' }>, opts: GhOptions,
  cli: { graphql: typeof ghGraphql; api(path: string, options: GhOptions): Promise<unknown> },
): Promise<ReadResults['image']> {
  // Resolve the Git path as a variable. Never follow download URLs or construct an API endpoint from README text.
  const [owner, name] = request.repo.split('/')
  const result = await cli.graphql<unknown>(imageQuery, { owner, name, expression: request.sha + ':' + request.path }, opts)
  const object = row(row(result).repository).object
  if (!object) return null
  const { oid, byteSize } = row(object)
  if (!isSha(oid) || byteSize === 0 || count(byteSize) > 12 * 1024 * 1024) return null
  const data = row(await cli.api('repos/' + request.repo + '/git/blobs/' + oid, { ...opts, maxBytes: 18 * 1024 * 1024 }))
  if (data.sha !== oid || data.size !== byteSize || data.encoding !== 'base64') malformed()
  const bytes = decode(data)
  const mime = imageType(bytes)
  return mime ? { mime, data: bytes.toString('base64') } : null
}

function file(data: Data, limit: number): SourceFile {
  const unavailable = { content: null, truncated: false }
  if (count(data.size) > 1_048_576 || data.encoding !== 'base64') return unavailable
  const bytes = decode(data)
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
      return { ...file(data, limit), name: filename(data.name), ...(imagePath(data.path) ? { path: data.path } : {}) }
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
