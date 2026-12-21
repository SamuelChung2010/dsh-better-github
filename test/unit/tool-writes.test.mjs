import assert from 'node:assert/strict'
import { test } from 'node:test'
import { agentHost, issue as target, pr, repo, repository, repositoryPath, response, sha } from '../helpers/agent-host.mjs'

const update = '2026-12-21T15:01:32Z'
const issue = { ...target, updated_at: update }
const url = 'https://github.invalid/' + repo

test('GitHub issue actions keep Markdown whitespace, clear fields explicitly and report ignored assignments', async t => {
  const host = agentHost(t, ({ path }) => {
    if (path === repositoryPath) return response({ ...repository, full_name: repo.toUpperCase() })
    if (path.endsWith('/comments')) return response({ id: 33, html_url: url + '/issues/128#issuecomment-33' })
    if (path.includes('/labels')) return response([{ name: 'UI' }])
    return response({ ...issue, state: 'open', labels: [{ name: 'UI' }], assignees: [], html_url: url + '/issues/128' })
  })
  const create = await host.approved('bgh_issue_create', { repo, title: 'Bug', body: '    indented\n', labels: ['UI'], assignees: ['test'] })
  assert.equal(create.status, 'ok')
  assert.deepEqual(create.ignored, ['assignees'])
  assert.equal(JSON.parse(host.writes()[0].input).body, '    indented\n')
  const edit = await host.approved('bgh_issue_update', {
    repo, number: 128, expectedUpdatedAt: update, body: '', state: 'closed', assignees: [], addLabels: ['UI'],
    removeLabels: ['old label'], comment: 'Fixed',
  })
  assert.equal(edit.commentId, 33)
  assert.deepEqual(edit.ignored, [])
  assert.ok(edit.url.endsWith('#issuecomment-33'))
  const [patch, labels, removal, comment] = host.writes().slice(1)
  assert.deepEqual(JSON.parse(patch.input), { body: '', state: 'closed', assignees: [] })
  assert.deepEqual(JSON.parse(labels.input), { labels: ['UI'] })
  assert.ok(removal.args.includes('DELETE'))
  assert.ok(removal.args[1].endsWith('/labels/old%20label'))
  assert.deepEqual(JSON.parse(comment.input), { body: 'Fixed' })
})

test('editing a changed item fails before the first mutation', async t => {
  let current = issue
  const host = agentHost(t, () => response(current))
  const stale = host.execution('bgh_issue_update', { repo, number: 128, title: 'Fix', expectedUpdatedAt: 'old' })
  assert.equal((await host.ask(stale)).kind, 'deny')
  const pending = host.execution('bgh_issue_update', { repo, number: 128, title: 'Fix', expectedUpdatedAt: update })
  assert.equal((await host.ask(pending)).kind, 'ask')
  current = { ...issue, updated_at: 'newer' }
  assert.equal((await host.run(pending)).code, 'conflict')
  assert.equal(host.writes().length, 0)
})

test('approval cannot follow redirects or switch kind or identity before dispatch, even with the same SHA and ref', async t => {
  let current
  const host = agentHost(t, () => response(current))
  for (const [name, args] of [
    ['bgh_pr_merge', {}],
    ['bgh_pr_review', { action: 'approve' }],
    ['bgh_pr_update', { title: 'changed' }],
    ['bgh_pr_comment', { body: 'changed' }],
  ]) {
    for (const change of [
      { base: { ...pr.base, repo: { full_name: 'elsewhere/archive' } } },
      { base: { ref: pr.base.ref } },
      { base: { ...pr.base, repo: { full_name: [repo] } } },
      { repository_url: 'https://api.github.com/repos/elsewhere/archive' },
      { number: 123 }, { node_id: 'different' }, { pull_request: {} }, { head: undefined },
    ]) {
      current = { ...pr, updated_at: update }
      const call = host.execution(name, { repo, number: pr.number, ...args })
      assert.equal((await host.ask(call)).kind, 'ask', name)
      current = { ...current, ...change }
      assert.equal((await host.run(call)).code, 'conflict', name)
    }
  }
  for (const change of [
    { repository_url: 'https://api.github.com/repos/elsewhere/archive' },
    { repository_url: 'https://another.invalid/repos/' + repo },
    { repository_url: [issue.repository_url] },
    { repository_url: undefined }, { number: 1 }, { pull_request: {} }, { head: pr.head, base: pr.base },
  ]) {
    current = issue
    const call = host.execution('bgh_issue_update', { repo, number: 128, state: 'closed' })
    assert.equal((await host.ask(call)).kind, 'ask')
    current = { ...issue, ...change }
    assert.equal((await host.run(call)).code, 'conflict')
  }
  assert.equal(host.writes().length, 0)
})

test('a transferred review thread cannot be resolved after approval', async t => {
  let owner = repo
  const host = agentHost(t, () => response({ data: { node: { pullRequest: { number: 131, repository: { nameWithOwner: owner } } } } }))
  const call = host.execution('bgh_pr_review', { repo, number: 131, action: 'resolve-thread', threadId: 'thread' })
  assert.equal((await host.ask(call)).kind, 'ask')
  owner = 'elsewhere/archive'
  assert.equal((await host.run(call)).code, 'conflict')
  assert.equal(host.reads().length, 2)
  assert.ok(host.reads().every(read => JSON.parse(read.input).query.startsWith('query')))
})

test('repository-level writes verify the canonical destination once after each grant and fail closed', async t => {
  let metadata
  const host = agentHost(t, ({ path }) => path === repositoryPath ? metadata : response({ object: { sha } }))
  for (const [name, args] of [
    ['bgh_issue_create', { title: 'Example' }],
    ['bgh_pr_create', { title: 'Example', base: 'main', head: 'feature' }],
    ['bgh_pr_create', { title: 'Example', head: 'feature' }],
    ['bgh_push_files', { branch: 'main', message: 'Change', files: [{ path: 'test', content: 'text' }] }],
    ['bgh_workflow', { action: 'rerun', runId: 1 }],
    ['bgh_workflow', { action: 'dispatch', workflow: 'ci.yml', ref: 'main' }],
  ]) {
    for (const [reply, code] of [
      [response({ ...repository, full_name: 'elsewhere/archive' }), 'conflict'],
      [response({}), 'conflict'], [response({ full_name: [repo] }), 'conflict'],
      [{ code: 1, stderr: 'HTTP 403' }, 'forbidden'],
    ]) {
      metadata = response(repository)
      const call = host.execution(name, { repo, ...args })
      assert.equal((await host.ask(call)).kind, 'ask', name)
      const before = host.reads().length
      metadata = reply
      const result = await host.run(call)
      assert.equal(result.code, code, name)
      assert.doesNotMatch(result.guidance, /may have been applied/u)
      assert.deepEqual(host.reads().slice(before).map(call => call.args[1]), [repositoryPath])
      assert.equal((await host.run(call)).code, 'approval-required')
    }
  }
  metadata = response({ ...repository, full_name: 'elsewhere/archive' })
  const pr = host.execution('bgh_pr_create', { repo, title: 'Example', head: 'feature' })
  assert.equal((await host.ask(pr)).kind, 'deny')
  assert.equal(host.writes().length, 0)
})

test('failed operations never retry partial writes or claim success on lost responses', async t => {
  const host = agentHost(t, ({ path }) => {
    if (path === repositoryPath) return response(repository)
    if (path.endsWith('/comments')) return { code: 1, stderr: 'network error' }
    if (path.endsWith('/issues')) return response({})
    return response(issue)
  })
  assert.equal((await host.approved('bgh_issue_create', { repo, title: 'test' })).code, 'unknown-result')
  const partial = await host.approved('bgh_issue_update', { repo, number: 128, state: 'open', comment: 'Thanks' })
  assert.equal(partial.code, 'network')
  assert.match(partial.guidance, /before retrying/u)
  assert.equal(host.writes().filter(call => call.args[1].endsWith('/comments')).length, 1)
})

test('PR creation resolves the actual default base for approval and preserves the supplied head and draft', async t => {
  const host = agentHost(t, ({ method }) => response(method === 'GET'
    ? { ...repository, default_branch: 'stable' }
    : { number: 131, draft: true, html_url: url + '/pull/131' }))
  const call = host.execution('bgh_pr_create', { repo, title: 'Feature', head: 'fork:topic', draft: true })
  const decision = await host.ask(call)
  assert.match(decision.reason, /fork:topic → stable.*draft true.*Feature/u)
  assert.equal(host.writes().length, 0)
  assert.equal(host.reads().length, 1)
  assert.equal((await host.run(call)).draft, true)
  assert.deepEqual(host.reads().map(call => call.args[1]), [repositoryPath, repositoryPath, repositoryPath + '/pulls'])
  assert.deepEqual(JSON.parse(host.writes()[0].input), { title: 'Feature', head: 'fork:topic', base: 'stable', draft: true })
})

test('PR edit, reviewers, labels, draft GraphQL node and conversation comments map to their own endpoints', async t => {
  const host = agentHost(t, ({ path }) => {
    if (path === 'graphql') return response({ data: { markPullRequestReadyForReview: { pullRequest: { isDraft: false } } } })
    if (path.endsWith('/comments')) return response({ id: 33, html_url: url + '/pull/131#issuecomment-33' })
    return response({ ...pr, updated_at: update })
  })
  const edit = await host.approved('bgh_pr_update', {
    repo, number: 131, expectedUpdatedAt: update, state: 'open', draft: false, reviewers: ['octocat'], labels: ['bug'],
  })
  assert.equal(edit.status, 'ok')
  const request = host.reads().find(call => call.args[1] === 'graphql')
  assert.deepEqual(JSON.parse(request.input).variables, { id: 'PR_131' })
  assert.match(JSON.parse(request.input).query, /markPullRequestReadyForReview/u)
  const comment = await host.approved('bgh_pr_comment', { repo, number: 131, body: 'Looks good' })
  assert.equal(comment.commentId, 33)
  assert.deepEqual(host.writes().map(call => call.args[1]), [
    'repos/' + repo + '/pulls/131', 'repos/' + repo + '/pulls/131/requested_reviewers',
    'repos/' + repo + '/issues/131/labels', 'repos/' + repo + '/issues/131/comments',
  ])
})

test('one review sends all inline ranges with GitHub field names and binds the inspected commit', async t => {
  const host = agentHost(t, ({ method }) => response(method === 'GET' ? pr : { id: 42, state: 'CHANGES_REQUESTED' }))
  const reviewed = await host.approved('bgh_pr_review', {
    repo, number: 131, action: 'request-changes', body: 'Please fix this', expectedHeadSha: sha,
    comments: [
      { path: 'a.ts', line: 4, side: 'LEFT', startLine: 2, body: 'Old lines' },
      { path: 'a.ts', line: 8, body: 'New line' },
    ],
  })
  assert.equal(reviewed.inlineComments, 2)
  assert.equal(host.writes().length, 1)
  assert.deepEqual(JSON.parse(host.writes()[0].input), {
    event: 'REQUEST_CHANGES', body: 'Please fix this', commit_id: sha,
    comments: [
      { path: 'a.ts', line: 4, side: 'LEFT', start_line: 2, start_side: 'LEFT', body: 'Old lines' },
      { path: 'a.ts', line: 8, side: 'RIGHT', body: 'New line' },
    ],
  })
})

test('file commits preserve executable mode and the entire base tree before a non-forced branch advance', async t => {
  const beforeTree = 'b'.repeat(40), nextTree = 'c'.repeat(40), commit = 'd'.repeat(40)
  const host = agentHost(t, ({ path, method }) => {
    if (path === repositoryPath) return response(repository)
    if (path.includes('/git/ref/')) return response({ object: { sha } })
    if (path.endsWith('/commits/' + sha)) return response({ tree: { sha: beforeTree } })
    if (path.includes('/trees/') && method === 'GET') return response({ truncated: false, tree: [
      { path: 'test.sh', type: 'blob', mode: '100755' }, { path: 'obsolete', type: 'blob', mode: '100644' },
    ] })
    if (path.endsWith('/trees')) return response({ sha: nextTree })
    if (path.endsWith('/commits')) return response({ sha: commit })
    if (path.endsWith('/refs/heads/feature')) return response({ object: { sha: commit } })
    return response({})
  })
  const result = await host.approved('bgh_push_files', {
    repo, branch: 'feature', message: 'Update',
    files: [{ path: 'test.sh', content: '#!/bin/sh\n' }, { path: 'obsolete', delete: true }],
  })
  assert.equal(result.commit, commit)
  assert.equal(host.reads().filter(call => call.args[1] === repositoryPath).length, 1)
  const [tree, created, ref] = host.writes()
  assert.deepEqual(JSON.parse(tree.input), { base_tree: beforeTree, tree: [
    { path: 'test.sh', mode: '100755', type: 'blob', content: '#!/bin/sh\n' },
    { path: 'obsolete', mode: '100644', type: 'blob', sha: null },
  ] })
  assert.deepEqual(JSON.parse(created.input), { message: 'Update', parents: [sha], tree: nextTree })
  assert.deepEqual(JSON.parse(ref.input), { sha: commit, force: false })
  assert.equal(host.writes().length, 3)
})

test('branch creation requires an explicit missing-ref response and happens only after preparing the commit', async t => {
  const host = agentHost(t, ({ path, method }) => {
    if (path === repositoryPath) return response(repository)
    if (path.endsWith('/heads/feature')) return { code: 1, stderr: 'HTTP 404' }
    if (path.endsWith('/heads/main')) return response({ object: { sha } })
    if (path.endsWith('/commits/' + sha)) return response({ tree: { sha } })
    if (path.includes('/trees/') && method === 'GET') return response({ tree: [], truncated: false })
    if (path.endsWith('/trees')) return response({ sha: 'b'.repeat(40) })
    if (path.endsWith('/commits')) return response({ sha: 'c'.repeat(40) })
    if (path.endsWith('/refs')) return response({ object: { sha: 'c'.repeat(40) } })
    return response({})
  })
  const result = await host.approved('bgh_push_files', {
    repo, branch: 'feature', baseBranch: 'main', message: 'Start branch', files: [{ path: 'test', content: 'hi' }],
  })
  assert.equal(result.status, 'ok')
  const writes = host.writes()
  assert.deepEqual(writes.map(call => call.args[1].split('/').at(-1)), ['trees', 'commits', 'refs'])
  assert.deepEqual(JSON.parse(writes[2].input), { ref: 'refs/heads/feature', sha: 'c'.repeat(40) })
})

test('network failures are never interpreted as an absent branch', async t => {
  const host = agentHost(t, () => ({ code: 1, stderr: 'network timeout' }))
  const call = host.execution('bgh_push_files', {
    repo, branch: 'feature', baseBranch: 'main', message: 'Start branch', files: [{ path: 'test', content: 'hi' }],
  })
  assert.equal((await host.ask(call)).kind, 'deny')
  assert.equal(host.reads().length, 1)
  assert.equal(host.writes().length, 0)
})
