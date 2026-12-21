/** Shared read-only identity checks before and after DSH approval. */
import { apiBase, ghApi, GhError, ghGraphql, isRepository } from '../gh.js';
/** gh follows repository redirects. Never carry a write grant across a rename or transfer. */
export async function readRepositoryTarget(repo, opts) {
    const data = await ghApi('repos/' + repo, opts);
    if (!isRepository(data?.full_name) || data.full_name.toLowerCase() !== repo.toLowerCase()) {
        throw new GhError('conflict', 'Could not verify the repository name. Reopen the intended repository.');
    }
    return data;
}
/** Mirror the panel's known blockers, including states where GitHub still says mergeable=true. */
export function canMerge(pr) {
    const status = pr.mergeable_state ?? 'unknown';
    return pr.state === 'open' && !pr.merged && !pr.draft && pr.mergeable !== false
        && typeof status === 'string' && !['blocked', 'dirty', 'behind', 'draft'].includes(status.toLowerCase());
}
/** Match the complete REST origin and path, including the GHES API prefix. */
export function matchesRepository(url, repo, host = 'github.com') {
    return typeof url === 'string' && url.toLowerCase() === (apiBase(host) + '/repos/' + repo).toLowerCase();
}
export function matchesTarget(data, kind, repo, host) {
    // PRs are addressable via the Issues API. Only the actual Pulls API shape
    // verifies a PR, and redirects must not change repository or object identity.
    const sameRepository = matchesRepository(data?.repository_url, repo, host);
    const baseRepo = data?.base?.repo?.full_name;
    const matchingKind = kind === 'pr'
        ? !!data?.head && typeof data.head === 'object' && !Array.isArray(data.head)
            && typeof baseRepo === 'string' && baseRepo.toLowerCase() === repo.toLowerCase()
            && (data.repository_url === undefined || sameRepository)
        : sameRepository && !data?.head && !data?.base;
    return matchingKind && data?.pull_request == null;
}
export async function readTarget(kind, args, opts) {
    const repo = String(args.repo);
    const path = 'repos/' + repo + (kind === 'pr' ? '/pulls/' : '/issues/') + String(args.number);
    const data = await ghApi(path, opts);
    if (!matchesTarget(data, kind, repo, opts.host) || data?.number !== args.number
        || (args.nodeId !== undefined && args.nodeId !== data.node_id)) {
        throw new GhError('conflict', 'The repository, item number or issue/PR type changed. Reopen the intended target.');
    }
    return data;
}
/** GraphQL node IDs are global. A thread may not expand an approval beyond the named PR. */
export async function verifyThreadTarget(args, opts) {
    const data = await ghGraphql('query($id:ID!){node(id:$id){... on PullRequestReviewThread{pullRequest{number repository{nameWithOwner}}}}}', { id: args.threadId }, opts);
    const parent = data?.node?.pullRequest;
    const owner = parent?.repository?.nameWithOwner;
    if (parent?.number !== args.number || typeof owner !== 'string' || owner.toLowerCase() !== String(args.repo).toLowerCase()) {
        throw new GhError('conflict', 'The review thread does not belong to the selected pull request.');
    }
}
//# sourceMappingURL=targets.js.map