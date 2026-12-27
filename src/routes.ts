/** Transport-independent, owner-only Fetch route below DSH's authenticated /api. */
import type { AuthStore } from './auth.js'
import type { ResolvedConfig } from './config.js'
import type { PanelResults, RequestData, ResponseData, Status } from './contracts.js'
import { GhError, ghApi, isLogin, isRepository, redact } from './gh.js'
import { readWorkspace } from './git.js'
import { readGitHub } from './reads.js'
import { WritePreviews } from './writes.js'
import { RepositoryActions, repositoryStats } from './repository-actions.js'

export const PANEL_ROUTE = '/api/dsh-better-github'
const MAX_REQUEST = 320 * 1024

export interface Connection {
  fetch: {
    register(route: {
      path: string
      methods: ['POST']
      requestBody: 'streaming'
      fetch(request: Request): Promise<Response>
    }): () => Promise<void>
  }
}

interface RouteDeps {
  marks?: ReturnType<typeof import('./baselines.js').baselines>
  changes?(): number
  onWrite?(): void
  config: ResolvedConfig
  store: AuthStore
  /** Workspace discovery only resolves registered IDs. Clone has a separate destination check. */
  workspacePath(id: string): string | undefined
}

function failure(code: string): never {
  throw new GhError(code, 'Invalid panel request.')
}

function json(payload: ResponseData, status = 200): Response {
  return Response.json(payload, {
    status,
    headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
  })
}

type Envelope = { data: RequestData; login?: string }

async function parse(request: Request, signal: AbortSignal): Promise<Envelope> {
  if (request.method !== 'POST' || request.headers.get('x-dsh-better-github') !== '1'
    || request.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json'
    || request.headers.get('sec-fetch-site') === 'cross-site') failure('forbidden')
  if (Number(request.headers.get('content-length')) > MAX_REQUEST) failure('too-large')
  const reader = request.body?.getReader()
  if (!reader) failure('validation')
  const cancel = () => { void reader.cancel().catch(() => {}) }
  signal.addEventListener('abort', cancel, { once: true })
  const chunks: Uint8Array[] = []
  let length = 0
  try {
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) break
      length += chunk.value.byteLength
      if (length > MAX_REQUEST) {
        void reader.cancel().catch(() => {})
        failure('too-large')
      }
      chunks.push(chunk.value)
    }
  } finally {
    signal.removeEventListener('abort', cancel)
    reader.releaseLock()
  }
  signal.throwIfAborted()
  let payload: Envelope
  try {
    payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)))
  } catch {
    failure('validation')
  }
  if (!payload || !payload.data || typeof payload.data.op !== 'string') failure('validation')
  const { data, login } = payload
  if (Object.keys(payload).some(key => key !== 'login' && key !== 'data')
    || (login !== undefined && !isLogin(login))) failure('validation')
  const only = (...fields: string[]) => {
    if (Object.keys(data).some(key => key !== 'op' && !fields.includes(key))) failure('validation')
  }
  if (data.op === 'status') {
    only('workspaceId', 'refresh')
    if (data.refresh !== undefined && typeof data.refresh !== 'boolean') failure('validation')
  }
  if (data.op === 'favorites') only('repo', 'pin')
  if (data.op === 'baseline') only('repo', 'number', 'sha')
  if (data.op === 'preview') only('mutation')
  if (data.op === 'repoStats') only('repos')
  if (data.op === 'repoPreview') only('action', 'repo', 'root', 'creation')
  if (data.op === 'confirm' || data.op === 'repoConfirm' || data.op === 'dismiss') {
    only('ticket')
    if (typeof data.ticket !== 'string' || !data.ticket || data.ticket.length > 64) failure('validation')
  }
  return payload
}

/** All route state belongs to one injection of the connection service. */
export function panelRoute({ config, marks, store, workspacePath, changes, onWrite }: RouteDeps) {
  const lifetime = new AbortController()
  const previews = new WritePreviews(config, store)
  const repositories = new RepositoryActions(config, store)
  let inFlight = 0
  // Git remotes can outlive a rename. The repository endpoint follows GitHub's
  // redirect, whereas the search qualifier requires the current full_name.
  let lastRepo: { login: string; remote: string; name: string; until: number } | undefined
  async function workspaceRepo(remote: string, login: string, signal: AbortSignal, refresh = false) {
    if (!refresh && lastRepo?.login === login && lastRepo.remote === remote && lastRepo.until > Date.now()) {
      return lastRepo.name
    }
    lastRepo = undefined
    try {
      const data = await ghApi<{ full_name?: string }>('repos/' + remote, {
        host: config.host, timeoutMs: Math.min(config.commandTimeoutMs, 6000), signal,
      })
      const name = data?.full_name
      if (name && isRepository(name) && redact(name) === name) {
        lastRepo = { login, remote, name, until: Date.now() + 60_000 }
        return name
      }
    } catch (error) {
      if (signal.aborted || (error instanceof GhError && error.code === 'cancelled')) throw error
      // Metadata is optional. Keep the repository switcher usable when offline.
    }
    return remote
  }

  async function status(data: Extract<RequestData, { op: 'status' }>, signal: AbortSignal): Promise<Status> {
    const { workspaceId, refresh } = data
    if (workspaceId !== undefined && (typeof workspaceId !== 'string' || !workspaceId || workspaceId.length > 256)) failure('validation')
    // A known workspace that cannot be resolved must not silently borrow an
    // unrelated configured directory. workspaceDir covers callers without one.
    const path = workspaceId ? workspacePath(workspaceId) : config.workspaceDir
    const [account, checkout] = await Promise.all([
      store.status(signal, refresh === true ? true : 'live'),
      path ? readWorkspace(path, signal, config.host) : undefined,
    ])
    const { repo = null, branch = null, remote = null } = checkout ?? {}
    const local = repo && redact(repo) === repo ? repo : null
    const name = local && account.login ? await workspaceRepo(local, account.login, signal, refresh) : local
    return {
      ...account, changes: changes?.(), host: config.host, allowedActions: config.allowedActions, readOnly: config.readOnly,
      workspace: {
        repo: name,
        branch: branch && redact(branch) === branch ? branch : null,
        remote: remote && redact(remote) === remote ? remote : null,
      },
    }
  }

  async function dispatch({ data, login }: Envelope, signal: AbortSignal): Promise<PanelResults[keyof PanelResults]> {
    if (data.op === 'status') return status(data, signal)
    if (data.op === 'dismiss') {
      previews.dismiss(data.ticket)
      repositories.tickets.dismiss(data.ticket)
      return null
    }
    if (!login || !isLogin(login)) failure('not-connected')
    // The OS login may have changed in another terminal. Never project fresh
    // repository data or prepare a change under a cached account name.
    const current = await store.status(signal, data.op === 'confirm' || data.op === 'repoConfirm' ? false : 'live')
    if (!current.login) failure('not-connected')
    if (current.login !== login) failure('account-changed')
    const options = { host: config.host, timeoutMs: config.commandTimeoutMs, signal }
    switch (data.op) {
      case 'repoPreview': return repositories.prepare(login, data, options)
      case 'repoStats': return repositoryStats(login, data.repos, options)
      case 'repoConfirm':
        try { return await repositories.confirm(login, data.ticket, options) }
        finally { onWrite?.() }
      case 'preview': return previews.prepare(login, data.mutation, options)
      case 'confirm':
        try { return await previews.confirm(login, data.ticket, options) }
        finally { onWrite?.() }
      case 'favorites':
        if (!marks) failure('storageError')
        return marks.favorites(config.host, login, data.repo, data.pin, signal)
      case 'baseline':
        if (!marks) failure('storageError')
        return marks.access(config.host, login, data.repo, data.number, data.sha, signal)
      case 'repos': case 'repository': case 'releases': case 'list': case 'detail': case 'notes':
      case 'workflows': case 'runs': case 'jobs': case 'log':
      case 'history': case 'branches': case 'source': case 'tree': case 'blob': case 'readme': case 'image':
      case 'commits': case 'compare':
      case 'threads': case 'files': case 'checks': case 'labels': case 'assignees':
        return readGitHub(data, { ...options, login, maxReadChars: config.maxReadChars })
      default: return failure('validation')
    }
  }

  async function fetch(request: Request): Promise<Response> {
    if (lifetime.signal.aborted) return json({ ok: false, code: 'cancelled' }, 503)
    if (inFlight >= 12) return json({ ok: false, code: 'busy' }, 429)
    inFlight++
    try {
      const signal = AbortSignal.any([request.signal, lifetime.signal])
      signal.throwIfAborted()
      const payload = await parse(request, signal)
      signal.throwIfAborted()
      return json({ ok: true, value: await dispatch(payload, signal) })
    } catch (error) {
      const code = error instanceof GhError ? error.code : request.signal.aborted || lifetime.signal.aborted ? 'cancelled' : 'internal'
      if (code === 'not-connected') store.invalidate()
      return json({ ok: false, code }, code === 'forbidden' ? 403 : code === 'too-large' ? 413 : 400)
    } finally {
      inFlight--
    }
  }

  return {
    fetch,
    dispose() { lifetime.abort(); lastRepo = undefined; previews.dispose(); repositories.tickets.dispose() },
  }
}
