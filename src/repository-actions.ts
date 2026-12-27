/** Owner-only actions on a repository. Only a clone preview accepts a local parent. */
import { actionAllowed } from './approval.js'
import type { AuthStore } from './auth.js'
import { cloneDestination, cloneRepository } from './clone.js'
import type { ResolvedConfig } from './config.js'
import type { PanelParams, RepoPreview, RepoResult } from './contracts.js'
import { ghApi, GhError, type GhOptions, isRepository, redact } from './gh.js'
import { Tickets } from './tickets.js'
import { readRepositoryTarget } from './tools/targets.js'

function check(value: unknown, code: string): asserts value {
  if (!value) throw new GhError(code, 'Could not verify this repository action.')
}

/** A 404 is meaningful only after checking access to the source repository. */
async function exists(path: string, options: GhOptions): Promise<boolean> {
  try {
    await ghApi(path, options)
    return true
  } catch (error) {
    if (error instanceof GhError && error.code === 'not-found') return false
    throw error
  }
}

async function publish({ action, repo, target }: RepoResult, options: GhOptions) {
  try {
    if (action === 'fork') {
      const data = await ghApi<{ full_name: string; fork: boolean }>('repos/' + repo + '/forks', {
        ...options, method: 'POST', body: { name: target.split('/')[1] },
      })
      check(data?.fork && isRepository(data.full_name) && data.full_name.toLowerCase() === target.toLowerCase(), 'unknown-result')
    } else {
      const result = await ghApi('user/starred/' + repo, { ...options, method: action === 'star' ? 'PUT' : 'DELETE' })
      check(result === undefined, 'unknown-result')
    }
  } catch (error) {
    if (error instanceof GhError && ['not-connected', 'forbidden', 'not-found', 'conflict', 'validation', 'rate-limit'].includes(error.code)) throw error
    throw new GhError('unknown-result', 'Check GitHub before retrying.')
  }
}

export class RepositoryActions {
  readonly tickets = new Tickets<RepoPreview & { repositoryId: number }>()

  constructor(private config: ResolvedConfig, private store: AuthStore) {}

  async #inspect(login: string, repo: string, action: RepoResult['action'], options: GhOptions) {
    const source = await readRepositoryTarget(repo, options)
    const repositoryId = source.id
    check(repositoryId && Number.isSafeInteger(repositoryId) && repositoryId > 0, 'conflict')
    let target = repo
    if (action === 'fork') {
      const [owner, name] = repo.split('/')
      check(owner!.toLowerCase() !== login.toLowerCase() && source.allow_forking !== false, 'fork-disabled')
      target = login + '/' + name
      check(isRepository(target), 'validation')
      check(!await exists('repos/' + target, options), 'fork-exists')
    } else if (action === 'star' || action === 'unstar') {
      action = await exists('user/starred/' + repo, options) ? 'unstar' : 'star'
    }
    return { repositoryId, action, target }
  }

  async prepare(login: string, request: PanelParams['repoPreview'], options: GhOptions): Promise<RepoPreview> {
    const { repo, action, root } = request
    check(isRepository(repo) && redact(repo) === repo && ['star', 'fork', 'clone'].includes(action), 'validation')
    check(action === 'clone' ? typeof root === 'string' : root === undefined, 'validation')
    check(actionAllowed(this.config, 'repo.' + action)
      || (action === 'star' && actionAllowed(this.config, 'repo.unstar')), 'read-only')
    const plan = await this.#inspect(login, repo, action, options)
    check(actionAllowed(this.config, 'repo.' + plan.action), 'read-only')
    if (action === 'clone') plan.target = await cloneDestination(root!, repo)
    options.signal?.throwIfAborted()
    const { repositoryId: _id, ...preview } = this.tickets.issue({ ...plan, login, repo, host: this.config.host })
    return preview
  }

  async confirm(login: string, ticket: string, options: GhOptions): Promise<RepoResult> {
    const preview = this.tickets.take(ticket, login, this.config.host)
    const { repo, target, action } = preview
    check(actionAllowed(this.config, 'repo.' + action), 'read-only')
    const fresh = await this.#inspect(login, repo, action, options)
    check(fresh.repositoryId === preview.repositoryId && fresh.action === action, 'conflict')
    const account = await this.store.status(options.signal, true)
    check(account.login === login, 'account-changed')
    check(preview.expires > Date.now(), 'expired')
    options.signal?.throwIfAborted()
    const result = { repo, target, action }
    if (action === 'clone') await cloneRepository(target, repo, options)
    else await publish(result, options)
    return result
  }
}
