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

/** Enforce a total response budget while preserving keys and complete array entries.
 * DSH rejects undefined and any other value that cannot round-trip through JSON.
 */
export function boundedResult(raw: unknown, max: number): unknown {
  const json = JSON.stringify(raw, (_key, value: unknown) => typeof value === 'string' ? redact(value) : value)
  if (json === undefined) return err('invalid-response', 'The GitHub response did not include a result.')
  const value = JSON.parse(json) as Record<string, unknown>
  if (json.length <= max || value.status !== 'ok') return value
  const result: Record<string, unknown> = { status: 'ok', truncated: true }
  if (max >= 512) result.guidance = 'For omitted data request fewer sections, smaller pages or a narrower range.'
  let remaining = Math.max(0, max - JSON.stringify(result).length)
  const prefix = (input: unknown): unknown => {
    const length = JSON.stringify(input).length
    if (length <= remaining) {
      remaining -= length
      return input
    }
    if (typeof input === 'string' && remaining > 40) {
      // Account for JSON escaping before cutting a string.
      let low = 0, high = Math.min(input.length, remaining)
      while (high - low > 1) {
        const mid = Math.floor((high + low) / 2)
        if (JSON.stringify(input.slice(0, mid)).length <= remaining - 16) low = mid
        else high = mid
      }
      const part = cap(input, low)
      remaining -= JSON.stringify(part).length
      return part
    }
    if (Array.isArray(input) && remaining >= 2) {
      const list: unknown[] = []
      remaining -= 2
      for (const item of input) {
        if (list.length) remaining--
        const itemLength = JSON.stringify(item).length
        if (itemLength > remaining && list.length) break
        const part = prefix(item)
        if (part === undefined) break
        list.push(part)
      }
      return list
    }
    if (input && typeof input === 'object' && remaining >= 2) {
      const fields: Record<string, unknown> = Object.create(null) as Record<string, unknown>
      remaining -= 2
      fill(input as Record<string, unknown>, fields)
      return fields
    }
    return undefined
  }
  function fill(source: Record<string, unknown>, target: Record<string, unknown>): void {
    // Preserve inexpensive metadata even when the first large section exhausts the budget.
    const properties = Object.entries(source).filter(([key]) => !Object.hasOwn(target, key))
    const small = (v: unknown) => v === null || (typeof v !== 'object' && String(v).length < 200)
    properties.sort((a, b) => Number(small(b[1])) - Number(small(a[1])))
    for (const [key, data] of properties) {
      if (remaining < 5) break
      remaining -= JSON.stringify(key).length + 2
      const part = prefix(data)
      if (part !== undefined) Object.defineProperty(target, key, { value: part, enumerable: true })
    }
  }
  fill(value, result)
  return result
}

export interface ToolRuntime {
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
    meta(count: number, total?: number) {
      const more = total === undefined ? count >= limit : page * limit < total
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
