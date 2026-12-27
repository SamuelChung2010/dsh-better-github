/** Owner-only actions on a repository. Only a clone preview accepts a local parent. */
import { actionAllowed } from './approval.js'
import type { AuthStore } from './auth.js'
import { cloneDestination, cloneRepository } from './clone.js'
import type { ResolvedConfig } from './config.js'
import type { PanelParams, RepoPreview, RepoResult, RepoStats } from './contracts.js'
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

/** Batch visible repositories. Only numeric aliases are generated, names are variables. */
export async function repositoryStats(login: string, repos: string[], options: GhOptions): Promise<RepoStats[]> {
  check(Array.isArray(repos) && repos.length > 0 && repos.length <= 25
    && repos.every(r => isRepository(r) && redact(r) === r), 'validation')
  const variables: Record<string, string> = {}
  const fields = repos.map((repo, i) => {
    const [owner, name] = repo.split('/')
    variables['o' + i] = owner!
    variables['n' + i] = name!
    return `r${i}:repository(owner:$o${i},name:$n${i}){nameWithOwner viewerHasStarred stargazerCount forkCount pushedAt primaryLanguage{name color}}`
  })
  const query = 'query(' + Object.keys(variables).map(k => '$' + k + ':String!').join(',') +
    '){viewer{login} ' + fields.join(' ') + '}'
  type Row = { nameWithOwner: string; viewerHasStarred: boolean; stargazerCount: number; forkCount: number
    pushedAt?: string; primaryLanguage?: { name: string; color: string } }
  // A missing private shortcut can return a partial response. Keep other verified rows.
  const { data } = await ghApi<{ data?: { viewer?: { login: string } } & Record<string, Row> }>(
    'graphql', { ...options, method: 'POST', body: { query, variables } })
  check(data?.viewer?.login === login, 'account-changed')
  return repos.flatMap((name, i) => {
    const r = data['r' + i]
    if (!r || !isRepository(r.nameWithOwner) || r.nameWithOwner.toLowerCase() !== name.toLowerCase()
      || typeof r.viewerHasStarred !== 'boolean' || ![r.stargazerCount, r.forkCount].every(n => Number.isSafeInteger(n) && n >= 0)) return []
    const lang = r.primaryLanguage
    return [{ name, stars: r.stargazerCount, starred: r.viewerHasStarred, forks: r.forkCount,
      language: typeof lang?.name === 'string' ? lang.name.slice(0, 64) : undefined,
      color: typeof lang?.color === 'string' && /^#[a-f0-9]{6}$/iu.test(lang.color) ? lang.color : undefined,
      pushed: typeof r.pushedAt === 'string' && Number.isFinite(Date.parse(r.pushedAt)) ? r.pushedAt : undefined }]
  })
}

async function publish({ action, repo, target, creation }: RepoPreview, options: GhOptions) {
  try {
    if (action === 'create' && creation) {
      const data = await ghApi<{ full_name: string; private: boolean }>('user/repos', {
        ...options, method: 'POST', body: { name: repo.split('/')[1], description: creation.description,
          private: creation.private, auto_init: creation.autoInit },
      })
      check(data?.private === creation.private && isRepository(data.full_name)
        && data.full_name.toLowerCase() === repo.toLowerCase(), 'unknown-result')
    } else if (action === 'fork') {
      const data = await ghApi<{ full_name: string; fork: boolean }>('repos/' + repo + '/forks', {
        ...options, method: 'POST', body: { name: target.split('/')[1] },
      })
      check(data?.fork && isRepository(data.full_name) && data.full_name.toLowerCase() === target.toLowerCase(), 'unknown-result')
    } else if (action === 'star' || action === 'unstar') {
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
    if (action === 'create') {
      check(repo.startsWith(login + '/') && !repo.toLowerCase().endsWith('.git'), 'validation')
      check(!await exists('repos/' + repo, options), 'repo-exists')
      return { action, target: repo, repositoryId: 0 }
    }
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
    const { repo, action, root, creation } = request
    check(isRepository(repo) && redact(repo) === repo && ['star', 'fork', 'clone', 'create'].includes(action), 'validation')
    if (action === 'create') {
      check(creation && Object.keys(creation).length === 3 && typeof creation.private === 'boolean'
        && typeof creation.autoInit === 'boolean' && typeof creation.description === 'string'
        && creation.description.length <= 350 && !/[\p{Cc}\p{Cf}]/u.test(creation.description)
        && redact(creation.description) === creation.description, 'validation')
    } else check(creation === undefined, 'validation')
    check(action === 'clone' ? typeof root === 'string' : root === undefined, 'validation')
    check(actionAllowed(this.config, 'repo.' + action)
      || (action === 'star' && actionAllowed(this.config, 'repo.unstar')), 'read-only')
    const plan = await this.#inspect(login, repo, action, options)
    check(actionAllowed(this.config, 'repo.' + plan.action), 'read-only')
    if (action === 'clone') plan.target = await cloneDestination(root!, repo)
    options.signal?.throwIfAborted()
    const { repositoryId: _id, ...preview } = this.tickets.issue({ ...plan, login, repo, creation, host: this.config.host })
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
    else await publish(preview, options)
    return result
  }
}
