/** Shared read-only identity checks before and after DSH approval. */
import { apiBase, ghApi, GhError, ghGraphql } from '../gh.js';
export async function readTarget(kind, args, opts) {
    const repo = String(args.repo);
    const path = 'repos/' + repo + (kind === 'pr' ? '/pulls/' : '/issues/') + String(args.number);
    const data = await ghApi(path, opts);
    const expected = (apiBase(opts.host ?? 'github.com') + '/repos/' + repo).toLowerCase();
    // PRs are addressable via the Issues API. Only the actual Pulls API shape
    // verifies a PR, and redirects must not change repository or object identity.
    const sameRepository = typeof data?.repository_url === 'string' && data.repository_url.toLowerCase() === expected;
    const baseRepo = data?.base?.repo?.full_name;
    const matchingKind = kind === 'pr'
        ? !!data?.head && typeof data.head === 'object' && !Array.isArray(data.head)
            && typeof baseRepo === 'string' && baseRepo.toLowerCase() === repo.toLowerCase()
            && (data.repository_url === undefined || sameRepository)
        : sameRepository && !data?.head && !data?.base;
    if (!matchingKind || data?.pull_request != null || data?.number !== args.number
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