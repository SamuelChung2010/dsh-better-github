/**
 * Credential resolution and login flows.
 *
 * Three sources converge on one record: an existing GitHub CLI login, a
 * pasted personal access token, or the OAuth device flow. The token is stored
 * in the DSH credential store when the host exposes it, otherwise in
 * `$DSH_HOME/.dsh-gh/auth.json` with owner-only permissions. It is never
 * returned to the browser half, written to a tool result, or logged.
 * @module dsh-gh/auth
 */
import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { apiBase, ghJson, redact, runGh, webBase } from './gh.js'
import type { ResolvedConfig } from './config.js'
import type { AuthRecord, DeviceFlowPoll, DeviceFlowStart, ResolvedAuth, TokenCheck, TokenType } from './types.js'

/** Credential record key used with the DSH credentials seam. */
const CREDENTIAL_KEY = 'dsh-gh/auth'
/** Key written before the plugin was renamed; read once so an existing login survives. */
const LEGACY_CREDENTIAL_KEY = 'dsh-github/auth'
/** Session cache lifetime for a resolved credential. */
const RESOLVE_TTL_MS = 30_000

/** Minimal structural view of the host credentials service. */
interface CredentialsLike {
  readRecord?: (key: string) => Promise<{ kind?: string; payload?: unknown } | undefined>
  modifyRecord?: (key: string, mutate: (current: unknown) => Promise<unknown>) => Promise<unknown>
  deleteRecord?: (key: string) => Promise<void>
}

/** The shape stored inside a credential record. */
interface StoredPayload {
  version: 1
  host: string
  login: string
  token: string
  tokenType: TokenType
  scopes: string[]
  obtainedAt: string
  refreshToken?: string
  expiresAt?: string
}

/**
 * Resolve the credential file path.
 * @returns the absolute path under the DSH home directory.
 */
export function authFilePath(): string {
  return join(dshHome(), '.dsh-gh', 'auth.json')
}

/** The credential file written before the rename. */
function legacyAuthFilePath(): string {
  return join(dshHome(), '.dsh-github', 'auth.json')
}

/** Resolve the DSH home directory. */
function dshHome(): string {
  return process.env.DSH_HOME !== undefined && process.env.DSH_HOME.trim() !== '' ? process.env.DSH_HOME.trim() : join(homedir(), '.dsh')
}

/** Whether a value is a usable stored payload. */
function isStoredPayload(value: unknown): value is StoredPayload {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return typeof record.token === 'string' && record.token !== '' && typeof record.host === 'string'
}

/**
 * Persist and load the credential record.
 *
 * The DSH credentials seam is preferred because it keeps the record with the
 * deployment's other secrets; a filesystem record is the portable fallback
 * when the seam is absent or rejects the plugin-owned key.
 */
export class AuthStore {
  readonly #ctx: { get?: (name: string) => unknown } | undefined
  readonly #config: ResolvedConfig
  #cached: { record: AuthRecord; at: number } | null = null

  constructor(ctx: { get?: (name: string) => unknown } | undefined, config: ResolvedConfig) {
    this.#ctx = ctx
    this.#config = config
  }

  /**
   * The credentials seam, when the host exposes one.
   *
   * `ctx.get()` is used instead of a property read: Cordis throws on an
   * undeclared service access, and the seam is optional for this plugin.
   */
  get #credentials(): CredentialsLike | undefined {
    try {
      const value = this.#ctx?.get?.('credentials')
      return value !== undefined && value !== null && typeof value === 'object' ? value as CredentialsLike : undefined
    } catch {
      return undefined
    }
  }

  /**
   * Load the stored record.
   * @returns the record, or null when nothing is stored.
   */
  async load(): Promise<AuthRecord | null> {
    const credentials = this.#credentials
    if (credentials?.readRecord !== undefined) {
      for (const key of [CREDENTIAL_KEY, LEGACY_CREDENTIAL_KEY]) {
        try {
          const record = await credentials.readRecord(key)
          if (isStoredPayload(record?.payload)) return { ...record.payload, version: 1 }
        } catch {
          // Try the next key, then the file records.
        }
      }
    }
    for (const path of [authFilePath(), legacyAuthFilePath()]) {
      try {
        const text = await readFile(path, 'utf8')
        const parsed: unknown = JSON.parse(text)
        if (isStoredPayload(parsed)) return { ...parsed, version: 1 }
      } catch {
        // Try the next path.
      }
    }
    return null
  }

  /**
   * Store a record and prime the resolution cache.
   * @param record - the credential to persist.
   */
  async save(record: AuthRecord): Promise<void> {
    const payload: StoredPayload = {
      version: 1,
      host: record.host,
      login: record.login,
      token: record.token,
      tokenType: record.tokenType,
      scopes: record.scopes,
      obtainedAt: record.obtainedAt,
      ...record.refreshToken !== undefined ? { refreshToken: record.refreshToken } : {},
      ...record.expiresAt !== undefined ? { expiresAt: record.expiresAt } : {},
    }
    let stored = false
    const credentials = this.#credentials
    if (credentials?.modifyRecord !== undefined) {
      try {
        await credentials.modifyRecord(CREDENTIAL_KEY, async () => ({ kind: 'grant', payload }))
        stored = true
      } catch {
        stored = false
      }
    }
    if (!stored) {
      const path = authFilePath()
      await mkdir(join(path, '..'), { recursive: true, mode: 0o700 })
      await writeFile(path, `${JSON.stringify(payload, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
      await chmod(path, 0o600).catch(() => {})
    }
    await this.#dropLegacy(credentials)
    this.#cached = { record, at: Date.now() }
  }

  /** Remove the pre-rename record after a successful save. */
  async #dropLegacy(credentials: CredentialsLike | undefined): Promise<void> {
    if (credentials?.deleteRecord !== undefined) {
      try {
        await credentials.deleteRecord(LEGACY_CREDENTIAL_KEY)
      } catch {
        // Ignore: the legacy file record is removed below.
      }
    }
    await rm(legacyAuthFilePath(), { force: true }).catch(() => {})
  }

  /** Remove the stored record from every backend. */
  async clear(): Promise<void> {
    this.#cached = null
    const credentials = this.#credentials
    if (credentials?.deleteRecord !== undefined) {
      for (const key of [CREDENTIAL_KEY, LEGACY_CREDENTIAL_KEY]) {
        try {
          await credentials.deleteRecord(key)
        } catch {
          // Ignore: the file record is removed below.
        }
      }
    }
    await rm(authFilePath(), { force: true }).catch(() => {})
    await rm(legacyAuthFilePath(), { force: true }).catch(() => {})
  }

  /** Drop the in-memory cache so the next resolution re-reads storage. */
  invalidate(): void {
    this.#cached = null
  }

  /**
   * Resolve the credential in configured order.
   * @returns the record and its source, or null when nothing is available.
   */
  async resolve(): Promise<ResolvedAuth | null> {
    const cached = this.#cached
    if (cached !== null && Date.now() - cached.at < RESOLVE_TTL_MS) return { record: cached.record, source: 'stored' }
    const sources = this.#config.authSources
    if (sources.includes('stored')) {
      const stored = await this.load()
      if (stored !== null) {
        this.#cached = { record: stored, at: Date.now() }
        return { record: stored, source: 'stored' }
      }
    }
    if (sources.includes('gh')) {
      const fromGh = await this.#fromGh()
      if (fromGh !== null) {
        this.#cached = { record: fromGh, at: Date.now() }
        return { record: fromGh, source: 'gh' }
      }
    }
    if (sources.includes('env')) {
      const value = process.env[this.#config.tokenEnv]
      if (value !== undefined && value.trim() !== '') {
        const record: AuthRecord = {
          version: 1,
          host: this.#config.host,
          login: '',
          token: value.trim(),
          tokenType: 'pat',
          scopes: [],
          obtainedAt: new Date().toISOString(),
        }
        return { record, source: 'env' }
      }
    }
    return null
  }

  /** Read the GitHub CLI login for the configured host. */
  async #fromGh(): Promise<AuthRecord | null> {
    try {
      const token = (await runGh(['auth', 'token', '--hostname', this.#config.host], { host: this.#config.host, timeoutMs: 10_000 })).stdout.trim()
      if (token === '') return null
      const status = await ghAuthStatus(this.#config.host)
      const entry = status?.hosts?.[this.#config.host]?.[0]
      const scopes = typeof entry?.scopes === 'string' ? entry.scopes.split(/,\s*/u).filter(Boolean) : []
      return {
        version: 1,
        host: this.#config.host,
        login: typeof entry?.login === 'string' ? entry.login : '',
        token,
        tokenType: 'gh',
        scopes,
        obtainedAt: new Date().toISOString(),
      }
    } catch {
      return null
    }
  }
}

/** One host entry as `gh auth status --json hosts` reports it. */
export interface GhHostStatus {
  state?: string
  active?: boolean
  host?: string
  login?: string
  tokenSource?: string
  scopes?: string
  gitProtocol?: string
  error?: string
}

/**
 * Read `gh auth status --json hosts`.
 * @param host - the host to inspect.
 * @returns the parsed status, or null when `gh` is missing or fails.
 */
export async function ghAuthStatus(host: string): Promise<{ hosts?: Record<string, GhHostStatus[]> } | null> {
  try {
    return await ghJson<{ hosts?: Record<string, GhHostStatus[]> }>(['auth', 'status', '--json', 'hosts'], { host, timeoutMs: 10_000 })
  } catch {
    return null
  }
}

/**
 * Validate a token against the GitHub REST API.
 * @param token - the credential to test.
 * @param host - the target host.
 * @returns the login and granted scopes, or a failure description.
 */
export async function validateToken(token: string, host: string): Promise<TokenCheck> {
  try {
    const response = await fetch(`${apiBase(host)}/user`, {
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        'user-agent': 'dsh-gh',
      },
      signal: AbortSignal.timeout(15_000),
    })
    if (!response.ok) {
      const body = await response.text().catch(() => '')
      return { ok: false, status: response.status, message: redact(`GitHub returned HTTP ${response.status}: ${body.slice(0, 200)}`, [token]) }
    }
    const user = await response.json() as { login?: string }
    const scopesHeader = response.headers.get('x-oauth-scopes') ?? ''
    const scopes = scopesHeader.split(/,\s*/u).filter(Boolean)
    return { ok: true, login: typeof user.login === 'string' ? user.login : '', scopes, status: response.status }
  } catch (error) {
    return { ok: false, message: redact(`could not reach ${apiBase(host)}: ${(error as Error).message}`, [token]) }
  }
}

/**
 * Build a record from a validated token.
 * @param token - the credential.
 * @param host - the target host.
 * @param tokenType - how the token was obtained.
 * @param check - the validation result.
 * @returns the record to store.
 */
export function recordFromToken(token: string, host: string, tokenType: TokenType, check: TokenCheck): AuthRecord {
  return {
    version: 1,
    host,
    login: check.login ?? '',
    token,
    tokenType,
    scopes: check.scopes ?? [],
    obtainedAt: new Date().toISOString(),
  }
}

/** A live OAuth device-flow session. */
export class DeviceFlowSession {
  /** The user-facing half: code, verification URL, and lifetime. */
  readonly start: DeviceFlowStart
  readonly #clientId: string
  readonly #host: string
  readonly #scopes: string[]
  readonly #deviceCode: string
  #intervalMs: number

  constructor(clientId: string, host: string, scopes: string[], start: DeviceFlowStart, deviceCode: string) {
    this.#clientId = clientId
    this.#host = host
    this.#scopes = scopes
    this.#deviceCode = deviceCode
    this.start = start
    this.#intervalMs = Math.max(start.interval, 5) * 1000
  }

  /** Milliseconds the caller should wait between polls. */
  get intervalMs(): number {
    return this.#intervalMs
  }

  /**
   * Poll once for the token.
   * @returns the current state of the flow.
   */
  async poll(): Promise<DeviceFlowPoll> {
    let response: Response
    try {
      response = await fetch(`${webBase(this.#host)}/login/oauth/access_token`, {
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/json', 'user-agent': 'dsh-gh' },
        body: JSON.stringify({
          client_id: this.#clientId,
          device_code: this.#deviceCode,
          grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        }),
        signal: AbortSignal.timeout(15_000),
      })
    } catch (error) {
      return { status: 'error', message: redact((error as Error).message, []) }
    }
    return this.#interpret(await response.json().catch(() => ({})) as Record<string, unknown>)
  }

  /** Interpret one token-endpoint response. */
  #interpret(body: Record<string, unknown>): DeviceFlowPoll {
    const error = typeof body.error === 'string' ? body.error : ''
    if (error === 'authorization_pending') return { status: 'pending' }
    if (error === 'slow_down') {
      this.#intervalMs += 5000
      return { status: 'slow_down' }
    }
    if (error === 'expired_token') return { status: 'expired' }
    if (error === 'access_denied') return { status: 'denied' }
    if (error !== '') {
      return { status: 'error', message: typeof body.error_description === 'string' ? body.error_description : error }
    }
    const token = typeof body.access_token === 'string' ? body.access_token : ''
    if (token === '') return { status: 'error', message: 'GitHub returned no access token' }
    const scope = typeof body.scope === 'string' ? body.scope.split(/[\s,]+/u).filter(Boolean) : this.#scopes
    return { status: 'success', token, scopes: scope }
  }
}

/**
 * Start an OAuth device-flow login.
 * @param options - client id, host, and requested scopes.
 * @returns a session whose `start` carries the code to show the user.
 */
export async function startDeviceFlow(options: { clientId: string; host: string; scopes: string[] }): Promise<DeviceFlowSession> {
  if (options.clientId.trim() === '') {
    throw new Error('no OAuth client id configured; set `oauthClientId` in the plugin configuration or use a personal access token')
  }
  const response = await fetch(`${webBase(options.host)}/login/device/code`, {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json', 'user-agent': 'dsh-gh' },
    body: JSON.stringify({ client_id: options.clientId, scope: options.scopes.join(' ') }),
    signal: AbortSignal.timeout(15_000),
  })
  const body = await response.json().catch(() => ({})) as Record<string, unknown>
  const deviceCode = typeof body.device_code === 'string' ? body.device_code : ''
  const userCode = typeof body.user_code === 'string' ? body.user_code : ''
  if (!response.ok || deviceCode === '' || userCode === '') {
    const detail = typeof body.error_description === 'string' ? body.error_description : `HTTP ${response.status}`
    throw new Error(`could not start the GitHub device flow: ${detail}`)
  }
  const start: DeviceFlowStart = {
    userCode,
    verificationUri: typeof body.verification_uri === 'string' ? body.verification_uri : `${webBase(options.host)}/login/device`,
    expiresIn: typeof body.expires_in === 'number' ? body.expires_in : 900,
    interval: typeof body.interval === 'number' ? body.interval : 5,
  }
  return new DeviceFlowSession(options.clientId, options.host, options.scopes, start, deviceCode)
}
