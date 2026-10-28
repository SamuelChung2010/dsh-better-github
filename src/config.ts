/**
 * Plugin configuration.
 *
 * Hand-rolled validation keeps the package free of `@deepseek-ai/schemastery`
 * at runtime; the shape is a plain object the Cordis loader hands to `apply`.
 * @module dsh-github/config
 */

/** Where the plugin looks for a credential, in order. */
export type AuthSource = 'stored' | 'gh' | 'env'

/** Resolved configuration with defaults applied. */
export interface ResolvedConfig {
  /** GitHub host, `github.com` or a GitHub Enterprise hostname. */
  host: string
  /** Credential lookup order. */
  authSources: AuthSource[]
  /** Environment variable consulted when `env` is in `authSources`. */
  tokenEnv: string
  /** OAuth App client id used by the in-plugin device flow (public). */
  oauthClientId: string
  /** OAuth scopes requested by the device flow. */
  oauthScopes: string[]
  /** Working directory used when a call does not name a repository. */
  workspaceDir: string
  /** Write actions the approval gate allows at all. `['*']` allows every write. */
  allowedActions: string[]
  /** When true, write tools are denied outright and never registered. */
  readOnly: boolean
  /** Cap on characters returned by a single read tool. */
  maxReadChars: number
  /** Cap on characters of diff/patch content returned. */
  maxDiffChars: number
  /** Timeout for one `gh` invocation. */
  commandTimeoutMs: number
  /** When true, the login surface is registered in the Web client. */
  showLoginUi: boolean
}

/** The raw config object as it appears in `cordis.yml`. */
export type PluginConfig = Partial<{
  host: string
  authSources: AuthSource[]
  tokenEnv: string
  oauthClientId: string
  oauthScopes: string[]
  workspaceDir: string
  allowedActions: string[]
  readOnly: boolean
  maxReadChars: number
  maxDiffChars: number
  commandTimeoutMs: number
  showLoginUi: boolean
}>

const DEFAULT_SCOPES = ['repo', 'read:org', 'workflow', 'read:user']

function stringArray(value: unknown, fallback: string[]): string[] {
  if (!Array.isArray(value)) return fallback
  const out = value.filter((item): item is string => typeof item === 'string' && item.trim() !== '')
  return out.length > 0 ? out : fallback
}

function positiveInt(value: unknown, fallback: number, max: number): number {
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n) || n <= 0) return fallback
  return Math.min(Math.floor(n), max)
}

function hostOf(value: unknown): string {
  if (typeof value !== 'string' || value.trim() === '') return 'github.com'
  const trimmed = value.trim().replace(/^https?:\/\//u, '').replace(/\/+$/u, '')
  return trimmed === '' ? 'github.com' : trimmed
}

function authSourcesOf(value: unknown): AuthSource[] {
  const allowed: AuthSource[] = ['stored', 'gh', 'env']
  if (!Array.isArray(value)) return allowed
  const out = value.filter((item): item is AuthSource => allowed.includes(item as AuthSource))
  return out.length > 0 ? out : allowed
}

/**
 * Validate and default the plugin configuration.
 * @param raw - the config object from `cordis.yml`, possibly undefined.
 * @returns the resolved configuration.
 */
export function resolveConfig(raw: PluginConfig | undefined): ResolvedConfig {
  const input = raw ?? {}
  return {
    host: hostOf(input.host),
    authSources: authSourcesOf(input.authSources),
    tokenEnv: typeof input.tokenEnv === 'string' && input.tokenEnv.trim() !== '' ? input.tokenEnv.trim() : 'GITHUB_TOKEN',
    oauthClientId: typeof input.oauthClientId === 'string' ? input.oauthClientId.trim() : '',
    oauthScopes: stringArray(input.oauthScopes, DEFAULT_SCOPES),
    workspaceDir: typeof input.workspaceDir === 'string' && input.workspaceDir.trim() !== '' ? input.workspaceDir.trim() : '',
    allowedActions: stringArray(input.allowedActions, ['*']),
    readOnly: input.readOnly === true,
    maxReadChars: positiveInt(input.maxReadChars, 40_000, 400_000),
    maxDiffChars: positiveInt(input.maxDiffChars, 60_000, 400_000),
    commandTimeoutMs: positiveInt(input.commandTimeoutMs, 60_000, 600_000),
    showLoginUi: input.showLoginUi !== false,
  }
}
