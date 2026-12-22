/** Shared contracts for DSH's raw JSON Schema tool registry. */
import type { AuthRecord, ContentBlock, JsonSchema, ResolvedAuth, ToolErrorValue, ToolExecutionLike } from '../types.js'
import type { ResolvedConfig } from '../config.js'
import type { AuthStore } from '../auth.js'
import { GhError, isRepository, redact } from '../gh.js'
import { readWorkspace } from '../git.js'

export const OUTPUT = {
  schema: {
    oneOf: [
      { type: 'object', properties: { status: { type: 'string', const: 'ok' } }, required: ['status'] },
      {
        type: 'object',
        additionalProperties: false,
        properties: {
          status: { type: 'string', const: 'error' }, code: { type: 'string' },
          message: { type: 'string' }, guidance: { type: 'string' },
        },
        required: ['status', 'code', 'message'],
      },
    ],
  },
  render(_args: Record<string, unknown>, value: unknown): ContentBlock[] {
    // Native and programmatic calls receive the same compact, parseable value.
    return [{ type: 'text', text: JSON.stringify(value) }]
  },
}

export function err(code: string, message: string, guidance?: string): ToolErrorValue {
  return { status: 'error', code, message, ...guidance ? { guidance } : {} }
}

export function cap(value: string, max: number): string {
  if (value.length <= max) return value
  const end = Math.max(0, Math.floor(max))
  return value.slice(0, /[\uD800-\uDBFF]/u.test(value[end - 1] ?? '') ? end - 1 : end) + '… (truncated)'
}

/** JSON string length excluding the two quotation marks in the model's output. */
export function encodedLength(text: string): number {
  return JSON.stringify(text).length - 2
}

/** Largest prefix (or log tail) within the serialized budget, without splitting a surrogate pair. */
export function encodedSlice(text: string, budget: number, tail = false): string {
  const slice = (length: number): string => {
    const at = tail ? text.length - length : length
    const split = /[\uD800-\uDBFF]/u.test(text[at - 1] ?? '') && /[\uDC00-\uDFFF]/u.test(text[at] ?? '')
    return tail ? text.slice(split ? at + 1 : at) : text.slice(0, split ? at - 1 : at)
  }
  let low = 0, high = Math.min(text.length, budget) + 1
  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2)
    if (encodedLength(slice(mid)) <= budget) low = mid
    else high = mid
  }
  return slice(low)
}

const excerpts = new Set(['body', 'message', 'description', 'patch', 'diff', 'log'])

/**
 * Keep every row and continuation token. Share the remaining budget across expandable
 * text, preserving short comments before long descriptions. If identifiers and
 * metadata alone cannot fit, ask for a smaller page instead of skipping entries.
 * File content has its own line/column cursor and must never be clipped here.
 */
export function boundedResult(raw: unknown, max: number): unknown {
  const json = JSON.stringify(raw, (_key, value: unknown) => typeof value === 'string' ? redact(value) : value)
  if (json === undefined) return err('invalid-response', 'The GitHub response did not include a result.')
  const value = JSON.parse(json) as Record<string, unknown>
  if (json.length <= max || value.status !== 'ok') return value

  const fields: Array<{ parent: Record<string, unknown>; key: string; text: string; length: number }> = []
  const marker = '… (truncated)'
  function collect(data: unknown): void {
    if (Array.isArray(data)) {
      for (const item of data) collect(item)
    } else if (data && typeof data === 'object') {
      const parent = data as Record<string, unknown>
      for (const [key, text] of Object.entries(parent)) {
        if (typeof text === 'string' && text.length > marker.length && excerpts.has(key)) {
          fields.push({ parent, key, text, length: encodedLength(text) })
        } else if (typeof text === 'object') collect(text)
      }
    }
  }
  collect(value)
  value.truncated = true
  let remaining = max - JSON.stringify(value).length
  for (const field of fields) remaining += field.length
  if (remaining < marker.length * fields.length) {
    return err('output-limit', 'This page is too large to return without skipping entries.',
      'Request fewer sections, a smaller limit (maxEntries for trees), or a narrower query.')
  }
  fields.sort((a, b) => a.length - b.length)
  for (const [index, field] of fields.entries()) {
    const share = Math.floor(remaining / (fields.length - index))
    let text = field.text
    if (field.length > share) {
      const tail = field.key === 'log'
      const piece = encodedSlice(text, share - marker.length, tail)
      text = tail ? marker + piece : piece + marker
      field.parent[field.key] = text
      // A large amount of escaping can exhaust the serialized budget even
      // when a diff fit the raw-text limit. Keep its specific flag accurate.
      if (field.key === 'diff' && value.diffTruncated === false) value.diffTruncated = true
      if (field.key === 'patch') {
        if (value.patchesTruncated === false) value.patchesTruncated = true
        else if (value.patchesTruncated === undefined && value.diffTruncated === false) value.diffTruncated = true
      }
    }
    remaining -= encodedLength(text)
  }
  return value
}

export interface ToolRuntime {
  onWrite?: () => void
  config: ResolvedConfig
  store: AuthStore
  lifetime?: AbortSignal
  workspaceDir(exec: ToolExecutionLike): Promise<string>
  auth(exec: ToolExecutionLike): Promise<ResolvedAuth | null>
}

type Host = { get?: (name: string) => unknown }

export function createRuntime(config: ResolvedConfig, store: AuthStore, ctx?: Host, lifetime?: AbortSignal): ToolRuntime {
  return {
    config, store, lifetime,
    async workspaceDir(exec) {
      const agent = exec.agent as { session?: { header?: { cwd?: unknown } } } | undefined
      const session = agent?.session
      const directories = ctx?.get?.('workingDirectory') as {
        get?(session: unknown): unknown
        host?(session: unknown): unknown
      } | undefined
      if (session && directories?.host?.(session)) {
        throw new GhError('remote-workspace', 'This session uses a remote execution host. Specify repo explicitly instead of using local Git.')
      }
      const cwd = session && (directories?.get?.(session) ?? session.header?.cwd)
      return typeof cwd === 'string' && cwd !== '' ? cwd : config.workspaceDir || process.cwd()
    },
    auth(exec) { return store.resolve(exec.signal) },
  }
}

export function withLifetime(runtime: ToolRuntime, exec: ToolExecutionLike): ToolExecutionLike {
  const signal = runtime.lifetime ? AbortSignal.any([exec.signal, runtime.lifetime]) : exec.signal
  signal.throwIfAborted()
  return { agent: exec.agent, token: exec.token, signal }
}

export type RepoResolution =
  | { ok: true; repo: string; source: 'argument' | 'workspace' }
  | { ok: false; error: ToolErrorValue }

export async function resolveRepo(runtime: ToolRuntime, exec: ToolExecutionLike, explicit: unknown): Promise<RepoResolution> {
  if (explicit !== undefined) {
    if (typeof explicit !== 'string' || !isRepository(explicit)) {
      return { ok: false, error: err('bad-repo', 'Specify a repository as owner/name, for example cli/cli.') }
    }
    return { ok: true, repo: explicit, source: 'argument' }
  }
  const info = await readWorkspace(await runtime.workspaceDir(exec), exec.signal, runtime.config.host)
  if (info.repo === null) {
    return { ok: false, error: err('no-repo', 'No unambiguous GitHub remote for this workspace.', 'Pass repo as owner/name.') }
  }
  return { ok: true, repo: info.repo, source: 'workspace' }
}

type AuthResolution = { ok: true; auth: AuthRecord; source: ResolvedAuth['source'] } | { ok: false; error: ToolErrorValue }

export async function requireAuth(runtime: ToolRuntime, exec: ToolExecutionLike): Promise<AuthResolution> {
  const resolved = await runtime.auth(exec)
  if (!resolved) {
    return { ok: false, error: err('not-connected', 'No connected GitHub account.', 'Open GitHub in the sidebar or run gh auth login in a terminal.') }
  }
  return { ok: true, auth: resolved.record, source: resolved.source }
}

/** Keep whitespace in Markdown and file contents. */
export function requiredString(args: Record<string, unknown>, key: string): string | null {
  const value = args[key]
  return typeof value === 'string' && value.trim() !== '' ? value : null
}

export function optionalString(args: Record<string, unknown>, key: string): string | undefined {
  return requiredString(args, key) ?? undefined
}

export function optionalInt(args: Record<string, unknown>, key: string, fallback: number, max: number): number {
  const value = args[key]
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) return fallback
  return Math.min(value, max)
}

export function optionalBool(args: Record<string, unknown>, key: string): boolean {
  return args[key] === true
}

export function parameters(properties: JsonSchema, required: string[] = []): JsonSchema {
  return { type: 'object', additionalProperties: false, properties, ...required.length ? { required } : {} }
}

export const repoField = { type: 'string', description: 'owner/name. Defaults to the session repository.' }
export const pageFields = {
  page: { type: 'integer', description: 'Page, starting at 1.' },
  limit: { type: 'integer', description: 'Items per page, default 20, max 100.' },
}

export function pagination(args: Record<string, unknown>) {
  const page = optionalInt(args, 'page', 1, Number.MAX_SAFE_INTEGER)
  const limit = optionalInt(args, 'limit', 20, 100)
  return {
    page, limit,
    query: 'per_page=' + limit + '&page=' + page,
    slice<T>(items: T[]) { return items.slice((page - 1) * limit, page * limit) },
    meta(count: number, total?: number) {
      const more = count > 0 && (total === undefined ? count >= limit : page * limit < total)
      return { count, page, ...more ? { nextPage: page + 1 } : {} }
    },
  }
}

export function isRepoPath(path: string): boolean {
  return path.length > 0 && path.length <= 1024 && !/[\\\p{Cc}\p{Cf}]/u.test(path)
    && path.split('/').every(part => part !== '' && part !== '.' && part !== '..' && part.toLowerCase() !== '.git')
}

/**
 * DSH validates parameters in defineTool(), but raw definitions receive the caller's JSON.
 * Validate the exact subset our schemas use, including nested review/file entries, before
 * resolving a repository, asking for approval or invoking a CLI.
 */
export function invalidArguments(schema: JsonSchema, value: unknown, name = 'arguments'): string | undefined {
  if (schema.type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return name + ' must be an object.'
    const properties = (schema.properties ?? {}) as Record<string, JsonSchema>
    const args = value as Record<string, unknown>
    for (const key of (schema.required ?? []) as string[]) {
      if (!Object.hasOwn(args, key) || (typeof args[key] === 'string' && !args[key].trim())) return key + ' is required.'
    }
    for (const [key, field] of Object.entries(args)) {
      if (!Object.hasOwn(properties, key)) return name + ' contains an unsupported argument.'
      const invalid = invalidArguments(properties[key]!, field, key)
      if (invalid) return invalid
    }
  } else if (schema.type === 'array') {
    if (!Array.isArray(value) || value.length > 100) return name + ' must be an array of at most 100 items.'
    for (const field of value) {
      const invalid = invalidArguments(schema.items as JsonSchema, field, name + ' entry')
      if (invalid) return invalid
    }
  } else if (schema.type === 'integer') {
    if (!Number.isSafeInteger(value) || (value as number) < 1) return name + ' must be a positive safe integer.'
  } else if (typeof value !== schema.type) {
    return name + ' must be a ' + String(schema.type) + '.'
  } else if (Array.isArray(schema.enum) && !schema.enum.includes(value)) {
    return name + ' is not a supported value.'
  } else if (typeof value === 'string') {
    if (value.includes('\0') || value.length > (name === 'content' ? 1_000_000 : 65_536)) return name + ' is invalid or too long.'
    if (name === 'repo' && !isRepository(value)) return 'Specify a repository as owner/name.'
    if (name === 'title' && (!value.trim() || value.length > 256 || /[\p{Cc}\p{Cf}]/u.test(value))) return 'Specify a single-line title up to 256 characters.'
    if (['body', 'comment', 'message'].includes(name) && /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(value)) {
      return name + ' contains a control character.'
    }
    if (!['body', 'comment', 'content', 'message'].includes(name) && /[\p{Cc}\p{Cf}]/u.test(value)) return name + ' contains a control character.'
  }
  return undefined
}
