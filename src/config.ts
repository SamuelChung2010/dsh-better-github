/** Validation at the Cordis configuration boundary. */
export interface ResolvedConfig {
  /** A single trusted GitHub host. No model or browser input can override it. */
  host: string
  /** Fallback when DSH does not expose a session workspace. */
  workspaceDir: string
  /** An empty list denies all writes. ['*'] permits writes subject to approval. */
  allowedActions: string[]
  readOnly: boolean
  maxReadChars: number
  maxDiffChars: number
  commandTimeoutMs: number
}

export type PluginConfig = Partial<ResolvedConfig>

function positiveInt(value: unknown, fallback: number, max: number): number {
  const n = typeof value === 'string' ? Number(value) : value
  return typeof n === 'number' && Number.isFinite(n) && n >= 1 ? Math.min(Math.floor(n), max) : fallback
}

/** Accept HTTPS links to a host root, never userinfo, flags, paths or query strings. */
export function githubHost(value: unknown): string {
  if (value === undefined || value === '') return 'github.com'
  if (typeof value !== 'string') throw new TypeError('Expected a GitHub hostname')
  if (value.trim() === '') return 'github.com'
  const name = value.trim().replace(/^https:\/\//iu, '').replace(/\/$/u, '').toLowerCase()
  const label = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u
  if (name.length > 253 || !name.split('.').every(part => label.test(part))) {
    throw new TypeError('Expected a GitHub hostname without credentials, port, path or query')
  }
  return name
}

export function resolveConfig(raw?: PluginConfig): ResolvedConfig {
  const input = raw ?? {}
  if (input.readOnly !== undefined && typeof input.readOnly !== 'boolean') {
    throw new TypeError('readOnly must be a boolean')
  }
  const allowed = input.allowedActions === undefined ? ['*'] : input.allowedActions
  if (!Array.isArray(allowed) || allowed.some(item => typeof item !== 'string' || item.trim() === '')) {
    throw new TypeError('allowedActions must be an array of nonempty strings')
  }
  return {
    host: githubHost(input.host),
    workspaceDir: typeof input.workspaceDir === 'string' ? input.workspaceDir.trim() : '',
    allowedActions: [...new Set(allowed.map(action => action.trim()))],
    readOnly: input.readOnly === true,
    maxReadChars: positiveInt(input.maxReadChars, 40_000, 400_000),
    maxDiffChars: positiveInt(input.maxDiffChars, 60_000, 400_000),
    commandTimeoutMs: positiveInt(input.commandTimeoutMs, 60_000, 600_000),
  }
}
