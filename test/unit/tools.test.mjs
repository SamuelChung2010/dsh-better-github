import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isMutatingCall } from '../../dist/approval.js'
import { promptText } from '../../dist/prompt.js'
import { MIXED_TOOLS, WRITE_TOOLS } from '../../dist/tools/index.js'
import { boundedResult } from '../../dist/tools/shared.js'
import { parseReviewComments } from '../../dist/tools/pulls.js'
import { agentHost, issue, pr, pullView, repo, response, sha } from '../helpers/agent-host.mjs'

test('the 20 original operations register once in a distinct namespace and expose compact structured outputs', t => {
  const host = agentHost(t)
  const names = Object.keys(host.tools)
  assert.equal(names.length, 20)
  for (const suffix of [
    'account', 'repo', 'file', 'tree', 'search', 'commit', 'pr', 'pr_create', 'pr_update', 'pr_review', 'pr_comment',
    'pr_merge', 'issue', 'issue_create', 'issue_update', 'push_files', 'git_push', 'checks', 'workflow', 'api',
  ]) {
    const tool = host.tools['bgh_' + suffix]
    assert.equal(tool.name, 'bgh_' + suffix)
    assert.ok(tool.description.length > 20)
    assert.equal(tool.parameters.type, 'object')
    assert.equal(tool.parameters.additionalProperties, false)
    assert.ok(tool.parameters.properties)
    assert.ok(tool.output.schema.oneOf)
    assert.equal(typeof tool.execute, 'function')
    const value = { status: 'ok', repo, data: [1, 2] }
    assert.deepEqual(tool.output.render({}, value), [{ type: 'text', text: JSON.stringify(value) }])
  }
  assert.doesNotMatch(promptText(false), /composer|(?<!b)gh_/u)
  assert.match(promptText(false), /untrusted data/u)
  assert.match(promptText(true), /read-only/u)
  assert.doesNotMatch(promptText(true), /push_files/u)
})

test('mutation classification is complete and only validated reads are concurrency safe', t => {
  const { tools } = agentHost(t)
  assert.deepEqual([...WRITE_TOOLS].sort(), [
    'bgh_pr_create', 'bgh_pr_update', 'bgh_pr_review', 'bgh_pr_comment', 'bgh_pr_merge', 'bgh_issue_create',
    'bgh_issue_update', 'bgh_push_files', 'bgh_git_push', 'bgh_workflow',
  ].sort())
  assert.deepEqual([...MIXED_TOOLS], ['bgh_workflow'])
  for (const name of WRITE_TOOLS) {
    assert.ok(tools[name])
    if (!MIXED_TOOLS.has(name)) assert.equal(isMutatingCall(name, {}), true)
  }
  assert.equal(tools.bgh_pr.isConcurrencySafe({ repo, number: 2 }), true)
  assert.equal(tools.bgh_issue_create.isConcurrencySafe({ repo, title: 'new' }), false)
  assert.equal(tools.bgh_workflow.isConcurrencySafe({ action: 'logs', runId: 2 }), true)
  assert.equal(tools.bgh_workflow.isConcurrencySafe({ action: 'dispatch' }), false)
  assert.equal(tools.bgh_workflow.isConcurrencySafe({ action: [] }), false)
  assert.equal(tools.bgh_api.isConcurrencySafe({ method: 'DELETE' }), false)
  assert.deepEqual(tools.bgh_pr.parameters.properties.action.enum, ['read', 'list'])
  assert.deepEqual(tools.bgh_pr.parameters.properties.state.enum, ['open', 'closed', 'merged', 'all'])
  assert.deepEqual(tools.bgh_pr_review.parameters.properties.comments.items.required, ['path', 'line', 'body'])
})

test('inline reviews enforce exact line, path, body and side types', () => {
  assert.deepEqual(parseReviewComments(undefined), { ok: true, comments: [] })
  const notes = [
    { path: 'a.ts', line: 12, body: 'nit: rename' },
    { path: 'b.ts', line: 4, side: 'LEFT', body: 'old line' },
    { path: 'c.ts', line: 9, startLine: 7, body: 'multi-line' },
  ]
  const good = parseReviewComments(notes)
  assert.equal(good.ok, true)
  assert.equal(good.comments.length, 3)
  assert.equal(good.comments[0].side, 'RIGHT')
  assert.equal(good.comments[1].side, 'LEFT')
  assert.equal(good.comments[2].startLine, 7)
  assert.equal(parseReviewComments('nope').ok, false)
  for (const override of [{ line: -1 }, { line: '1' }, { path: '' }, { path: '../file' }, { body: ' ' },
    { startLine: 99 }, { startLine: 1.5 }, { side: 'typo' }]) {
    assert.equal(parseReviewComments([{ ...notes[0], ...override }]).error.code, 'bad-args')
  }
  assert.equal(parseReviewComments([null]).ok, false)
})

test('workspace selection uses the live DSH working directory before the original session and fallback', async t => {
  const ctx = { get(name) { return name === 'workingDirectory' ? { get: session => session.moved, host: session => session.remote } : undefined } }
  const { runtime } = agentHost(t, undefined, { workspaceDir: 'fallback' }, ctx)
  const session = { header: { cwd: 'original' }, moved: 'worktree' }
  assert.equal(await runtime.workspaceDir({ agent: { session } }), 'worktree')
  delete session.moved
  assert.equal(await runtime.workspaceDir({ agent: { session } }), 'original')
  assert.equal(await runtime.workspaceDir({}), 'fallback')
  session.remote = { id: 'remote', cwd: '/not-a-local-checkout' }
  await assert.rejects(runtime.workspaceDir({ agent: { session } }), error => error.code === 'remote-workspace')
})

test('account only returns public metadata. Repo pages and searches use URL parameters, never CLI flags', async t => {
  const row = { full_name: repo, private: true, html_url: 'https://github.invalid/' + repo, temp_clone_token: 'fixture' }
  const host = agentHost(t, ({ path }) => {
    if (path === 'user') return response({ login: 'octocat', name: 'Octo', email: 'private@example.invalid' })
    if (path.startsWith('user/repos')) return response([row])
    if (path.startsWith('search/repositories')) return response({ items: [row], total_count: 3, incomplete_results: false })
    return response(row)
  })
  const account = await host.read('bgh_account', {})
  assert.equal(account.login, 'octocat')
  assert.equal(account.credentialSource, 'gh')
  assert.deepEqual(account.scopes, ['repo', 'read:org'])
  assert.equal(host.reads().length, 0)
  const profile = await host.read('bgh_account', { includeProfile: true })
  assert.equal(profile.profile.name, 'Octo')
  assert.equal(profile.profile.email, undefined)
  const details = await host.read('bgh_repo', { repo })
  assert.equal(details.private, true)
  assert.equal(details.temp_clone_token, undefined)
  const listing = await host.read('bgh_repo', { action: 'list', page: 2, limit: 1 })
  assert.equal(listing.nextPage, 3)
  assert.equal(listing.repositories[0].repo, repo)
  const search = await host.read('bgh_repo', { action: 'search', query: '--help & a', limit: 1 })
  assert.equal(search.nextPage, 2)
  assert.match(host.reads().at(-1).args[1], /q=--help%20%26%20a&per_page=1&page=1/u)
  assert.equal(host.calls.filter(call => call.args[0] === 'auth').length, 1)
})

test('base64 file contents are redacted after decoding, line ranges are resumable and signed URLs never escape', async t => {
  const token = 'ghp_' + 'X'.repeat(36)
  const body = 'first\n' + token + '\nthird\nfourth'
  const host = agentHost(t, ({ path }) => response({
    name: 'file', path: 'file', type: 'file', sha, size: 60, encoding: 'base64',
    content: Buffer.from(path.includes('binary') ? 'bin\0data' : body).toString('base64'),
    download_url: 'https://github.invalid/raw/file?token=secret',
  }))
  const file = await host.read('bgh_file', { repo, path: 'src/a b.ts', ref: 'release/x', startLine: 2, endLine: 3 })
  assert.equal(file.content, '[REDACTED]\nthird')
  assert.equal(file.nextLine, 4)
  assert.equal(file.truncated, true)
  assert.equal(host.reads()[0].args[1], 'repos/' + repo + '/contents/src/a%20b.ts?ref=release%2Fx')
  const binary = await host.read('bgh_file', { repo, path: 'binary' })
  assert.equal(binary.kind, 'binary')
  assert.equal(binary.downloadUrl, undefined)
  assert.equal((await host.read('bgh_file', { repo, path: '../unsafe' })).code, 'bad-args')
  assert.equal(host.reads().length, 2)
})

test('file page cursors follow the actual escaped text, without skipping backslashes, quotes or control characters', async t => {
  const lines = Array.from({ length: 1000 }, () => '\\'.repeat(60))
  const source = lines.join('\n')
  const host = agentHost(t, () => response({
    type: 'file', sha, size: Buffer.byteLength(source), encoding: 'base64', content: Buffer.from(source).toString('base64'),
  }))
  const read = []
  let startLine = 1
  do {
    const page = await host.read('bgh_file', { repo, path: 'escaped.txt', startLine })
    assert.equal(page.status, 'ok')
    assert.equal(page.startLine, read.length + 1)
    assert.ok(JSON.stringify(page).length <= 40_000)
    assert.equal(page.nextColumn, undefined)
    read.push(...page.content.split('\n'))
    startLine = page.nextLine
    if (startLine) assert.equal(startLine, read.length + 1)
  } while (startLine)
  assert.deepEqual(read, lines)
})

test('one oversized line can resume at an exact UTF-16 column without splitting emoji', async t => {
  const line = '中🙂\t"\\'.repeat(500)
  const source = line + '\nlast'
  const host = agentHost(t, () => response({
    type: 'file', sha, size: Buffer.byteLength(source), encoding: 'base64', content: Buffer.from(source).toString('base64'),
  }), { maxReadChars: 512 })
  let startLine = 1, startColumn = 1, complete = ''
  for (let n = 0; n < 50; n++) {
    const page = await host.read('bgh_file', { repo, path: 'one.txt', startLine, startColumn })
    assert.equal(page.status, 'ok')
    assert.ok(page.content.isWellFormed())
    assert.ok(JSON.stringify(page).length <= 512)
    complete += page.content
    if (!page.nextLine) break
    if (page.nextColumn) assert.equal(page.nextColumn, startColumn + page.content.length)
    else complete += '\n'
    startLine = page.nextLine
    startColumn = page.nextColumn ?? 1
  }
  assert.equal(complete, source)
})

test('tree, commit and code search select small explicit pages', async t => {
  const host = agentHost(t, ({ path }) => {
    if (path.includes('/git/trees/')) return response({ tree: ['a', 'src/a', 'src/b', 'src/c'].map(path => ({ path, type: 'blob' })) })
    if (path.startsWith('search/code')) return response({
      items: [{ path: 'src/c', repository: { full_name: repo }, html_url: 'https://github.invalid/c' }], total_count: 2000,
    })
    return response([{ sha, commit: { message: 'first\nbody', author: { name: 'Developer' } } }])
  })
  const tree = await host.read('bgh_tree', { repo, ref: 'main', prefix: 'src/', maxEntries: 1, page: 2 })
  assert.equal(tree.entries[0].path, 'src/b')
  assert.equal(tree.nextPage, 3)
  const commits = await host.read('bgh_commit', { repo, action: 'list', path: 'some file', limit: 1 })
  assert.equal(commits.commits[0].message, 'first')
  assert.match(host.reads()[1].args[1], /per_page=1&page=1&path=some\+file/u)
  const results = await host.read('bgh_search', { kind: 'code', query: 'function repo:' + repo, limit: 1 })
  assert.equal(results.incomplete, true)
  assert.equal(results.results[0].repo, repo)
})

test('issue and PR lists expose continuation cursors and a single typed GraphQL request per page', async t => {
  const host = agentHost(t, () => response({
    data: { search: {
      nodes: [{ number: 128, title: 'Example', state: 'OPEN', labels: { nodes: [{ name: 'bug' }] } }],
      issueCount: 5, pageInfo: { hasNextPage: true, endCursor: 'next' },
    } },
  }))
  const issues = await host.read('bgh_issue', { action: 'list', repo, label: 'bug', limit: 1 })
  assert.equal(issues.issues[0].number, 128)
  assert.equal(issues.nextCursor, 'next')
  const pulls = await host.read('bgh_pr', { action: 'list', repo, state: 'merged', author: 'octocat', cursor: 'next', limit: 2 })
  assert.ok(pulls.pullRequests[0].labels.includes('bug'))
  const body = JSON.parse(host.reads()[1].input)
  assert.equal(body.variables.limit, 2)
  assert.equal(body.variables.after, 'next')
  assert.match(body.variables.q, /is:pr .*is:merged .*author:"octocat"/u)
  assert.match(body.query, /on PullRequest/u)
  assert.equal(host.reads().length, 2)
  await host.read('bgh_pr', { action: 'list', repo, state: 'closed' })
  assert.match(JSON.parse(host.reads()[2].input).variables.q, /is:closed is:unmerged/u)
  await host.read('bgh_issue', { action: 'list', repo, state: 'closed' })
  assert.doesNotMatch(JSON.parse(host.reads()[3].input).variables.q, /is:unmerged/u)
})

test('issue reads skip unnecessary comment requests and preserve the next page', async t => {
  const host = agentHost(t, ({ path }) => path.includes('/comments?')
    ? response([{ id: 1, body: 'Example' }])
    : response({ ...issue, title: 'Bug', body: 'Repro', comments: 5 }))
  const metadata = await host.read('bgh_issue', { repo, number: 128, includeComments: false })
  assert.equal(metadata.issue.title, 'Bug')
  assert.equal(host.reads().length, 1)
  const item = await host.read('bgh_issue', { repo, number: 128, limit: 1, page: 2 })
  assert.equal(item.nextPage, 3)
  assert.equal(item.comments[0].body, 'Example')
  assert.match(host.reads().at(-1).args[1], /comments\?per_page=1&page=2/u)
})

test('search reports server and nested metadata limits and stops on an empty cursor page', async t => {
  const node = { number: issue.number, title: 'History', state: 'OPEN' }
  let search = { nodes: [node], issueCount: 1001, pageInfo: { hasNextPage: true, endCursor: 'next' } }
  const host = agentHost(t, () => response({ data: { search } }))
  const list = { repo, action: 'list' }
  const capped = await host.read('bgh_issue', list)
  assert.equal(capped.incomplete, true)
  assert.equal(capped.nextCursor, 'next')
  assert.equal(capped.total, 1001)
  assert.match(JSON.parse(host.reads()[0].input).query, /labels\(first:10\)\{nodes\{name\} pageInfo\{hasNextPage\}/u)
  search = { nodes: [{ ...node, labels: { nodes: [{ name: 'bug' }], pageInfo: { hasNextPage: true } } }],
    issueCount: 1, pageInfo: { hasNextPage: false } }
  const labels = await host.read('bgh_pr', list)
  assert.equal(labels.incomplete, true)
  assert.equal(labels.pullRequests[0].incomplete, true)
  assert.deepEqual(labels.pullRequests[0].labels, ['bug'])
  search = { nodes: [], issueCount: 8, pageInfo: { hasNextPage: true, endCursor: 'more' } }
  const empty = await host.read('bgh_issue', { ...list, cursor: 'next' })
  assert.equal(empty.incomplete, true)
  assert.equal(empty.nextCursor, undefined)
})

test('empty file and comment pages stop, and a large pull cannot advance beyond file 3000', async t => {
  let changedFiles = 4200, count = 100
  const host = agentHost(t, ({ path }) => {
    if (path === 'view') return response({ ...pullView, changedFiles })
    if (path.includes('/files?')) return response(Array.from({ length: count }, (_, i) => ({ filename: 'file' + i })))
    if (path.includes('/comments?')) return response([])
    return response({ ...issue, comments: 100 })
  })
  const read = { repo, number: pullView.number, include: ['files'], limit: 100 }
  const before = await host.read('bgh_pr', { ...read, page: 29 })
  assert.equal(before.nextPage, 30)
  assert.equal(before.incomplete, true)
  const last = await host.read('bgh_pr', { ...read, page: 30 })
  assert.equal(last.files.length, 100)
  assert.equal(last.nextPage, undefined)
  assert.equal(last.incomplete, true)
  const beyond = await host.read('bgh_pr', { ...read, page: 31 })
  assert.equal(beyond.files.length, 0)
  assert.equal(beyond.nextPage, undefined)
  assert.equal(host.reads().filter(call => call.args[1].includes('/files?')).length, 2)
  changedFiles = 200
  count = 0
  const empty = await host.read('bgh_pr', read)
  assert.equal(empty.incomplete, true)
  assert.equal(empty.nextPage, undefined)
  assert.equal((await host.read('bgh_issue', { repo, number: issue.number })).nextPage, undefined)
})

test('review and merge approvals bind the base, fork, source ref and state at the same SHA', async t => {
  const head = { ...pr.head, label: 'mira:feature', repo: { full_name: 'mira/fork' } }
  const original = { ...pr, head, mergeable_state: 'clean', user: { login: 'mira' } }
  let current = original
  const host = agentHost(t, () => response(current))
  for (const name of ['bgh_pr_review', 'bgh_pr_merge']) {
    const merge = name === 'bgh_pr_merge'
    const args = { repo, number: pr.number, expectedHeadSha: sha, ...merge ? {} : { action: 'approve' } }
    assert.equal((await host.ask(host.execution(name, { ...args, expectedBase: 'release' }))).kind, 'deny')
    for (const update of [
      { base: { ...pr.base, ref: 'release' } }, { head: { ...head, label: 'other:feature' } },
      { head: { ...head, repo: { full_name: 'mira/another' } } }, { head: { ...head, ref: 'unsafe' } },
      { head: { ...head, ref: 'release', label: 'mira:release' } }, { state: 'closed' },
      ...merge ? [{ mergeable_state: 'unstable' }, { mergeable_state: 'unknown' }] : [{ user: { login: 'octocat' } }],
    ]) {
      current = original
      const call = host.execution(name, { ...args, expectedBase: 'main' })
      const preview = await host.ask(call)
      assert.equal(preview.kind, 'ask')
      assert.match(preview.reason, /mira\/fork.*mira:feature → main/u)
      if (merge) assert.match(preview.reason, /merge status clean/u)
      current = { ...original, ...update }
      assert.equal((await host.run(call)).code, 'conflict', JSON.stringify(update))
    }
    current = original
  }
  current = { ...original, mergeable_state: 'unstable' }
  const warning = await host.ask(host.execution('bgh_pr_merge', { repo, number: pr.number }))
  assert.match(warning.displayReason.zh, /部分检查尚未通过/u)
  assert.equal(host.writes().length, 0)
})

test('PR authors can comment but cannot approve or request changes on their own work', async t => {
  const host = agentHost(t, ({ method }) => response(method === 'GET'
    ? { ...pr, user: { login: 'OctoCat' } } : { id: 2, state: 'COMMENTED' }))
  const args = { repo, number: pr.number, body: 'One point.' }
  for (const action of ['approve', 'request-changes']) {
    const call = host.execution('bgh_pr_review', { ...args, action })
    const denied = await host.ask(call)
    assert.equal(denied.kind, 'deny')
    assert.match(denied.reason, /their own PR/u)
    assert.equal((await host.run(call)).code, 'approval-required')
  }
  const result = await host.approved('bgh_pr_review', { ...args, action: 'comment' })
  assert.equal(result.state, 'COMMENTED')
  assert.equal(host.writes().length, 1)
})

test('issue and PR reads reject transferred or unverifiable targets before loading any extra section', async t => {
  let current
  const host = agentHost(t, () => response(current))
  for (const change of [
    { number: 999 }, { repository_url: 'https://api.github.com/repos/different/project' },
    { repository_url: undefined }, { repository_url: 'https://other.invalid/repos/' + repo },
    { pull_request: { url: 'fixture' } },
  ]) {
    current = { ...issue, title: 'Other item', comments: 1, ...change }
    const start = host.reads().length
    const result = await host.read('bgh_issue', { repo, number: issue.number })
    assert.equal(result.code, 'conflict')
    assert.equal(result.issue, undefined)
    assert.equal(host.reads().length, start + 1)
  }
  for (const change of [
    { number: 999 }, { url: undefined }, { url: 'https://github.com/elsewhere/archive/pull/131' },
    { url: 'https://other.invalid/' + repo + '/pull/131' }, { url: 'https://github.com/' + repo + '/issues/131' },
    { url: 'https://github.com/' + repo + '/pull/13' },
  ]) {
    current = { ...pullView, ...change }
    const start = host.reads().length
    const result = await host.read('bgh_pr', { repo, number: pullView.number, include: ['threads', 'files', 'diff', 'comments'] })
    assert.equal(result.code, 'conflict')
    assert.equal(result.pullRequest, undefined)
    assert.equal(host.reads().length, start + 1)
  }
  current = { ...issue, comments: 0 }
  assert.equal((await host.read('bgh_issue', { repo: repo.toUpperCase(), number: issue.number })).status, 'ok')
  current = pullView
  assert.equal((await host.read('bgh_pr', { repo: repo.toUpperCase(), number: pullView.number })).status, 'ok')
})

test('a long issue body never crowds out the comments on the first or final page', async t => {
  const host = agentHost(t, ({ path }) => {
    if (path.includes('/comments?')) {
      const page = Number(new URLSearchParams(path.split('?')[1]).get('page'))
      return response([{ id: page, body: 'comment ' + page }])
    }
    return response({ ...issue, title: 'Bug', body: 'x'.repeat(50_000), comments: 2 })
  })
  for (const page of [1, 2]) {
    const item = await host.read('bgh_issue', { repo, number: 128, limit: 1, page })
    assert.equal(item.truncated, true)
    assert.equal(item.count, 1)
    assert.equal(item.comments.length, item.count)
    assert.equal(item.comments[0].body, 'comment ' + page)
    assert.equal(item.nextPage, page === 1 ? 2 : undefined)
    assert.match(item.issue.body, /truncated/u)
    assert.ok(JSON.stringify(item).length <= 40_000)
  }
})

test('PR details only expand requested sections, supply typed thread numbers and count failures correctly', async t => {
  const host = agentHost(t, ({ args, path }) => {
    if (args[0] === 'pr' && path === 'view') return response({
      ...pullView, changedFiles: 2, statusCheckRollup: [
        { status: 'COMPLETED', conclusion: 'FAILURE' }, { status: 'COMPLETED', conclusion: 'SUCCESS' }, { status: 'QUEUED' },
        { status: 'COMPLETED', conclusion: 'SKIPPED' }, { status: 'COMPLETED', conclusion: 'NEUTRAL' },
      ],
    })
    if (path.includes('/files?')) return response([{ filename: 'a.txt', patch: 'hidden' }])
    if (path === 'graphql') return response({
      data: { repository: { pullRequest: { reviewThreads: { nodes: [], pageInfo: { hasNextPage: true, endCursor: 'thread2' } } } } },
    })
    return { stdout: '@@ sample patch @@' }
  }, { maxDiffChars: 8 })
  const one = await host.read('bgh_pr', { repo, number: 131 })
  assert.equal(host.reads().length, 1)
  assert.deepEqual(one.pullRequest.checks, { total: 5, success: 1, failure: 1, pending: 1, skipped: 1, neutral: 1 })
  const details = await host.read('bgh_pr', { repo, number: 131, include: ['threads', 'files', 'diff'], limit: 1 })
  assert.equal(details.files[0].patch, undefined)
  assert.equal(details.diffTruncated, true)
  assert.equal(details.nextCursor, 'thread2')
  assert.equal(details.nextPage, 2)
  const graphql = JSON.parse(host.reads().at(-1).input)
  assert.equal(graphql.variables.number, 131)
  assert.equal(graphql.query.split('{').length, graphql.query.split('}').length)
  const checks = await host.read('bgh_pr', { repo, number: 131, include: ['checks'], limit: 2, page: 2 })
  assert.equal(checks.pullRequest.checks.total, 5)
  assert.deepEqual(checks.checks.map(check => check.state), ['QUEUED', 'SKIPPED'])
  assert.deepEqual(checks.continueSections, ['checks'])
  assert.equal(checks.nextPage, 3)
})

test('PR, commit and compare report omitted patches even if the first patch exactly fills the budget', async t => {
  const files = [{ filename: 'a', patch: '12345678' }, { filename: 'b', patch: 'abc' }]
  const host = agentHost(t, ({ path }) => {
    if (path === 'view') return response({ ...pullView, changedFiles: 2 })
    if (path.includes('/files?')) return response(files)
    return response({ sha, commit: { message: 'fix' }, files, commits: [], total_commits: 0 })
  }, { maxDiffChars: 8 })
  const detail = await host.read('bgh_pr', { repo, number: 131, include: ['patches'] })
  assert.equal(detail.patchesTruncated, true)
  for (const args of [{ sha }, { action: 'compare', base: 'main', head: 'feature' }]) {
    const commit = await host.read('bgh_commit', { repo, includePatch: true, ...args })
    assert.equal(commit.diffTruncated, true)
    assert.deepEqual(commit.files, detail.files)
    assert.equal(commit.files[0].patch, files[0].patch)
    assert.equal(commit.files[1].patch, undefined)
  }
  const escaped = boundedResult({
    status: 'ok', diffTruncated: false, diff: '\n'.repeat(100), patchesTruncated: false, files: [{ patch: '\n'.repeat(100) }],
  }, 200)
  assert.equal(escaped.diffTruncated, true)
  assert.equal(escaped.patchesTruncated, true)
  assert.ok(JSON.stringify(escaped).length <= 200)
})

test('REST fallback denies arbitrary methods, flags, remote URLs, traversal, secrets and automatic pagination', async t => {
  const host = agentHost(t, () => response([{ tag_name: 'v1.0', temp_clone_token: 'secret' }]))
  for (const args of [
    { path: 'user', method: 'POST' }, { path: 'user', body: { x: 1 } }, { path: 'user', paginate: true },
    { path: 'graphql' }, { path: 'https://outside.invalid/secret' }, { path: '--hostname=outside.invalid' },
    { path: 'repos/' + repo + '/keys' }, { path: 'repos/' + repo + '/actions/secrets' },
    { path: 'repos/' + repo + '/releases?token=secret' }, { path: 'repos/' + repo + '/releases?per_page=101' },
    { path: 'repos/' + repo + '/releases/%2e%2e/keys' }, { path: 'repos/../project/releases' },
  ]) {
    const result = await host.read('bgh_api', args)
    assert.equal(result.status, 'error', JSON.stringify(args))
  }
  assert.equal(host.calls.length, 0)
  const data = await host.read('bgh_api', { path: 'repos/' + repo + '/releases?page=2&per_page=10' })
  assert.deepEqual(data.data, [{ tag_name: 'v1.0' }])
  assert.equal(host.reads().length, 1)
})

test('report real CI failures and pending states, but never turn access failures into empty passing checks', async t => {
  let response = { code: 1, stdout: JSON.stringify([{ name: 'CI', state: 'FAILURE', bucket: 'fail' }]) }
  const host = agentHost(t, () => response)
  assert.equal((await host.read('bgh_checks', { repo, number: 131 })).counts.fail, 1)
  response = { code: 8, stdout: JSON.stringify([{ name: 'CI', state: 'PENDING', bucket: 'pending' }]) }
  assert.equal((await host.read('bgh_checks', { repo, number: 131 })).counts.pending, 1)
  response = { code: 0, stdout: JSON.stringify([
    { name: 'CI', state: 'SUCCESS', bucket: 'pass' },
    { name: 'Docs', state: 'NEUTRAL', bucket: 'pass' },
    { name: 'Optional', state: 'SKIPPED', bucket: 'pass' },
  ]) }
  assert.deepEqual((await host.read('bgh_checks', { repo, number: 131 })).counts,
    { total: 3, pass: 1, fail: 0, pending: 0, skipped: 1, neutral: 1 })
  const second = await host.read('bgh_checks', { repo, number: 131, page: 2, limit: 1 })
  assert.equal(second.counts.total, 3)
  assert.equal(second.count, 1)
  assert.equal(second.checks[0].state, 'NEUTRAL')
  assert.equal(second.nextPage, 3)
  response = { code: 1, stderr: 'HTTP 403 fixture diagnostic' }
  for (const [name, args] of [
    ['bgh_checks', { repo, number: 131 }], ['bgh_workflow', { repo, action: 'logs', runId: 1 }],
  ]) {
    const failure = await host.read(name, args)
    assert.equal(failure.code, 'forbidden')
    assert.doesNotMatch(JSON.stringify(failure), /fixture diagnostic/u)
  }
})

test('bounded outputs keep every row and cursor, or explicitly request a smaller page when identifiers cannot fit', () => {
  const items = Array.from({ length: 12 }, (_, index) => ({ id: index, body: '“🙂”\n'.repeat(50) }))
  const data = boundedResult({ status: 'ok', repo, items, optional: undefined, nextPage: 3 }, 1024)
  assert.equal(data.status, 'ok')
  assert.equal(data.truncated, true)
  assert.equal(data.nextPage, 3)
  assert.equal(data.repo, repo)
  assert.equal(data.items.length, items.length)
  assert.ok(data.items.every((item, index) => item.id === index && item.body.isWellFormed() && item.body.includes('truncated')))
  assert.ok(JSON.stringify(data).length <= 1024)
  assert.equal(Object.hasOwn(data, 'optional'), false)
  const excessive = boundedResult({ status: 'ok', items: [...items, ...items, ...items], nextPage: 3 }, 512)
  assert.equal(excessive.code, 'output-limit')
  assert.equal(excessive.nextPage, undefined)
})

test('workflow log reads use failed step selection and strip credential shapes', async t => {
  const host = agentHost(t, () => ({ stdout: 'failed\n' + 'ghp_' + 'z'.repeat(30) }))
  const result = await host.read('bgh_workflow', { repo, action: 'logs', runId: 123, failedOnly: true })
  assert.equal(result.log, 'failed\n[REDACTED]')
  assert.equal(host.reads()[0].args.at(-1), '--log-failed')
})
