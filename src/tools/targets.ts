/** Shared read-only identity checks before and after DSH approval. */
import { apiBase, ghApi, GhError, ghGraphql, type GhOptions } from '../gh.js'

interface WriteTarget {
  number: number
  repository_url?: string
  pull_request?: unknown
  head?: { sha?: string; ref?: string }
  base?: { ref?: string; repo?: { full_name?: string } }
  node_id?: string
  state?: string
  draft?: boolean
  merged?: boolean
  mergeable?: boolean
  updated_at?: string
}

type Args = Record<string, unknown>

export async function readTarget(kind: 'issue' | 'pr', args: Args, opts: GhOptions): Promise<WriteTarget> {
  const repo = String(args.repo)
  const path = 'repos/' + repo + (kind === 'pr' ? '/pulls/' : '/issues/') + String(args.number)
  const data = await ghApi<WriteTarget>(path, opts)
  const expected = (apiBase(opts.host ?? 'github.com') + '/repos/' + repo).toLowerCase()
  // PRs are addressable via the Issues API. Only the actual Pulls API shape
  // verifies a PR, and redirects must not change repository or object identity.
  const sameRepository = typeof data?.repository_url === 'string' && data.repository_url.toLowerCase() === expected
  const baseRepo = data?.base?.repo?.full_name
  const matchingKind = kind === 'pr'
    ? !!data?.head && typeof data.head === 'object' && !Array.isArray(data.head)
      && typeof baseRepo === 'string' && baseRepo.toLowerCase() === repo.toLowerCase()
      && (data.repository_url === undefined || sameRepository)
    : sameRepository && !data?.head && !data?.base
  if (!matchingKind || data?.pull_request != null || data?.number !== args.number
    || (args.nodeId !== undefined && args.nodeId !== data.node_id)) {
    throw new GhError('conflict', 'The repository, item number or issue/PR type changed. Reopen the intended target.')
  }
  return data
}

/** GraphQL node IDs are global. A thread may not expand an approval beyond the named PR. */
export async function verifyThreadTarget(args: Args, opts: GhOptions): Promise<void> {
  const data = await ghGraphql<{ node?: { pullRequest?: { number?: number; repository?: { nameWithOwner?: string } } } }>(
    'query($id:ID!){node(id:$id){... on PullRequestReviewThread{pullRequest{number repository{nameWithOwner}}}}}',
    { id: args.threadId }, opts)
  const parent = data?.node?.pullRequest
  const owner = parent?.repository?.nameWithOwner
  if (parent?.number !== args.number || typeof owner !== 'string' || owner.toLowerCase() !== String(args.repo).toLowerCase()) {
    throw new GhError('conflict', 'The review thread does not belong to the selected pull request.')
  }
}
