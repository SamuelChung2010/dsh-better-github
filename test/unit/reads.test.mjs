import assert from 'node:assert/strict'
import { test } from 'node:test'
import { GhError } from '../../dist/gh.js'
import { readGitHub } from '../../dist/reads.js'

const repo = 'sample/widgets'
const issue = { repo, kind: 'issue', number: 42 }
const pr = { ...issue, kind: 'pr' }
const list = { op: 'list', repo, kind: 'issue', state: 'open', sort: 'updated', filter: 'all', query: '', page: 1 }
const stamp = '2026-10-04T15:00:00Z'
const rawIssue = {
  repository_url: 'https://github.example.org/api/v3/repos/Sample/widgets',
  number: 42, title: 'Fix navigation', body: '  first\nlast\n', user: { login: 'abc', email: 'hidden' },
  labels: [{ name: 'bug', color: '333333' }, 'help wanted'], assignees: [{ login: 'dev_1' }],
  created_at: stamp, updated_at: stamp, state: 'open', comments: 3, extra: 'hidden',
}
const rawPr = {
  ...rawIssue, merged: true, state: 'closed', draft: false,
  head: { sha: 'c'.repeat(40), ref: 'nav', label: 'fork:nav' },
  base: { ref: 'main', repo: { full_name: repo } }, additions: 3, deletions: 1,
  changed_files: 2, mergeable: null, mergeable_state: 'unknown',
}
const rawRepo = { full_name: repo, private: true, default_branch: 'main', description: null, owner: { email: 'hidden' } }
const projectedRepo = { name: repo, private: true, defaultBranch: 'main', description: '' }

function fake(response) {
  const calls = []
  const opts = { host: 'github.example.org', signal: new AbortController().signal, timeoutMs: 1200 }
  const handle = async (input, options) => {
    assert.equal(options.signal, opts.signal)
    assert.equal(options.host, opts.host)
    assert.equal(options.timeoutMs, opts.timeoutMs)
    assert.equal(options.body, undefined)
    assert.equal(options.method ?? 'GET', 'GET')
    assert.equal(options.paginate, undefined)
    calls.push(input)
    if (response instanceof Error) throw response
    return response
  }
  return { calls, read: request => readGitHub(request, opts, { api: handle, run: handle }) }
}

test('read requests validate every operation and parameter before using a transport', async () => {
  const client = fake(null)
  const requests = [
    null, [], {}, { op: 'constructor' }, { op: '__proto__' }, { op: 'raw', path: 'user' },
    { op: 'labels', page: 1 }, { op: 'assignees', repo, page: 0 },
    { op: 'releases', repo, page: 0 }, { op: 'releases', repo, page: 1001 },
    { op: 'releases', repo, page: 1, method: 'POST' }, { op: 'releases', repo: '../widgets', page: 1 },
    { op: 'repository', repo: 'owner/..' }, { op: 'repository', repo: 'aa/b?page=4' },
    { op: 'repos', page: 1, query: ['x'] }, { op: 'repos', page: 2, query: repo },
    { op: 'detail', ...issue, kind: 'pull' }, { op: 'detail', ...pr, number: '42' },
    { op: 'detail', ...issue, number: 0 }, { op: 'detail', ...pr, number: 2 ** 31 },
    { op: 'notes', ...issue, section: 'reviews', page: 1 }, { op: 'notes', ...pr, section: '../../user', page: 1 },
    { op: 'notes', ...pr, section: 'comments', page: 1.25 }, { op: 'checks', ...issue },
    { op: 'files', ...issue, page: 1 }, { op: 'files', ...pr, page: 301 },
    { ...list, page: 41 }, { ...list, repo: 'bad/../../org' }, { ...list, direction: 'asc' },
    { ...list, state: 'merged' }, { ...list, state: 'x' }, { ...list, filter: 'review' },
    { ...list, sort: 'updated&page=4' }, { ...list, filter: 'constructor' }, { ...list, query: 'x\n' },
    { ...list, query: 'ghp_aaaaaaaaaaaa' }, { ...list, query: 'x'.repeat(201) }, { ...list, query: '"\\' },
  ]
  for (const request of requests) await assert.rejects(client.read(request), { name: 'GhError', code: 'validation' })
  assert.deepEqual(client.calls, [])
})

const releases = { op: 'releases', repo, page: 2 }
const releaseBase = 'https://github.example.org/Sample/widgets/releases/'
const asset = { name: 'app.zip', size: 4096, browser_download_url: releaseBase + 'download/v1/app.zip' }
const release = {
  id: 123, name: 'Version 1', tag_name: 'v1', html_url: releaseBase + 'tag/v1', assets: [asset],
  draft: false, prerelease: true, body: 'Notes', created_at: '2026-10-01T00:00:00Z', published_at: stamp,
  author: { login: 'lin', email: 'private' }, upload_url: 'private',
}

test('releases use one bounded GET and only project display fields, including draft fallbacks', async () => {
  const client = fake(Array(10).fill(release))
  const page = await client.read(releases)
  assert.deepEqual(client.calls, ['repos/sample/widgets/releases?per_page=10&page=2'])
  assert.equal(page.more, true)
  assert.deepEqual(page.items[0], {
    id: 123, name: 'Version 1', tag: 'v1', url: release.html_url, author: 'lin', date: stamp,
    draft: false, prerelease: true, body: 'Notes', truncated: false, assetCount: 1,
    assets: [{ name: 'app.zip', size: 4096, url: asset.browser_download_url }],
  })
  const draft = { ...release, name: null, tag_name: null, html_url: releaseBase + 'tag/untagged-234',
    author: null, draft: true, published_at: null, body: null, assets: [] }
  const result = await fake([draft]).read(releases)
  assert.equal(result.more, false)
  assert.deepEqual(result.items[0], {
    id: 123, name: '', tag: '', url: draft.html_url, author: '', date: draft.created_at,
    draft: true, prerelease: true, body: '', truncated: false, assetCount: 0, assets: [],
  })
  assert.deepEqual(await fake([]).read(releases), { items: [], more: false })
  await assert.rejects(fake(Array(11).fill(release)).read(releases), { code: 'gh-bad-json' })
})

test('release pages cannot advertise other repositories, credentials or untrusted asset URLs', async () => {
  const bad = [
    'https://example.org/Sample/widgets/releases/', 'http://github.example.org/Sample/widgets/releases/',
    'https://user@github.example.org/Sample/widgets/releases/', 'https://github.example.org/Sample/other/releases/',
    releaseBase + '%2e%2e/', releaseBase + '%5c/', releaseBase + '%2F/',
  ]
  for (const root of bad) {
    await assert.rejects(fake([{ ...release, html_url: root + 'tag/v1' }]).read(releases), { code: 'conflict' })
  }
  const urls = [...bad.map(root => root + 'download/v1/app.zip'), asset.browser_download_url + '?sig=private',
    releaseBase + 'download/v2/app.zip', releaseBase + 'download/v1/other.zip', 'javascript:alert(1)']
  const assets = [asset, ...urls.map(browser_download_url => ({ ...asset, browser_download_url }))]
  const page = await fake([{ ...release, assets }]).read(releases)
  assert.equal(page.items[0].assetCount, assets.length)
  assert.deepEqual(page.items[0].assets, [{ name: 'app.zip', size: 4096, url: asset.browser_download_url }])
})

test('release notes and assets have hard limits, preserving slash tags and encoded filenames', async () => {
  const file = { ...asset, name: '桌面.zip', browser_download_url: releaseBase + 'download/sdk%2Fv1/%E6%A1%8C%E9%9D%A2.zip' }
  const result = await fake([{ ...release, tag_name: 'sdk/v1', html_url: releaseBase + 'tag/sdk/v1',
    assets: Array(51).fill(file), body: 'a'.repeat(15999) + '🌿' }]).read(releases)
  const item = result.items[0]
  assert.equal(item.truncated, true)
  assert.equal(item.body, 'a'.repeat(15999))
  assert.equal(item.assetCount, 51)
  assert.equal(item.assets.length, 50)
  assert.equal(item.assets[0].url, file.browser_download_url)
})

test('repository discovery uses the signed-in account, direct lookup or a bounded name search', async () => {
  const recent = fake(Array(25).fill(rawRepo))
  const result = await recent.read({ op: 'repos', query: ' ', page: 2 })
  assert.equal(result.more, true)
  assert.deepEqual(result.items[0], projectedRepo)
  assert.deepEqual(recent.calls, ['user/repos?sort=pushed&direction=desc&per_page=25&page=2'])
  const direct = fake(rawRepo)
  assert.deepEqual(await direct.read({ op: 'repository', repo }), projectedRepo)
  assert.deepEqual(await direct.read({ op: 'repos', query: repo, page: 1 }), { items: [projectedRepo], more: false })
  assert.deepEqual(direct.calls, ['repos/' + repo, 'repos/' + repo])
  const search = fake({ total_count: 1, incomplete_results: false, items: [rawRepo] })
  const found = await search.read({ op: 'repos', query: '聊天 & widgets', page: 1 })
  assert.deepEqual(found, { items: [projectedRepo], more: false, total: 1, incomplete: false })
  const url = new URL(search.calls[0], 'https://api.github.com')
  assert.equal(url.pathname, '/search/repositories')
  assert.equal(url.searchParams.get('q'), '"聊天 & widgets" in:name fork:true')
})

test('issue search scopes keywords, encodes metacharacters and never returns raw body, user or links', async () => {
  const client = fake({ total_count: 1600, items: [rawIssue] })
  const page = await client.read({ ...list, filter: 'assigned', query: 'bug" OR repo:bad/other " &page=5', page: 40 })
  assert.deepEqual(page, {
    total: 1600, incomplete: true, more: false,
    items: [{
      number: 42, title: 'Fix navigation', author: 'abc', updatedAt: stamp, comments: 3,
      labels: ['bug', 'help wanted'], assignees: ['dev_1'], state: 'open', draft: false,
    }],
  })
  const url = new URL(client.calls[0], 'https://api.github.com')
  assert.equal(url.pathname, '/search/issues')
  assert.deepEqual([...url.searchParams], [
    ['q', 'repo:sample/widgets is:issue is:open assignee:@me "bug OR repo:bad/other &page=5"'],
    ['sort', 'updated'], ['order', 'desc'], ['per_page', '25'], ['page', '40'],
  ])
})

test('PR searches separate closed without merge, merged, mine and review requests', async () => {
  for (const [state, filter, qualifiers, merged] of [
    ['closed', 'mine', 'is:closed is:unmerged author:@me', false],
    ['merged', 'all', 'is:merged', true], ['all', 'review', 'review-requested:@me', true],
  ]) {
    const item = { ...rawIssue, state: 'closed', pull_request: { merged_at: merged ? stamp : null } }
    const client = fake({ total_count: 26, incomplete_results: true, items: [item] })
    const result = await client.read({ ...list, kind: 'pr', filter, state, sort: 'comments' })
    assert.equal(result.items[0].state, merged ? 'merged' : 'closed')
    assert.equal(result.incomplete, true)
    assert.equal(result.more, true)
    const url = new URL(client.calls[0], 'https://api.github.com')
    assert.equal(url.searchParams.get('q'), 'repo:sample/widgets is:pr ' + qualifiers)
    assert.equal(url.searchParams.get('sort'), 'comments')
  }
})

test('detail validates repository, number and kind before it can back a write preview', async () => {
  const client = fake(rawPr)
  const detail = await client.read({ op: 'detail', ...pr })
  assert.deepEqual(client.calls, ['repos/sample/widgets/pulls/42'])
  assert.equal(detail.state, 'merged')
  assert.deepEqual(detail.pull, {
    sha: 'c'.repeat(40), base: 'main', head: 'fork:nav', additions: 3, deletions: 1,
    files: 2, mergeable: null, mergeStatus: 'unknown',
  })
  const issueRequest = { op: 'detail', ...issue }
  assert.equal((await fake(rawIssue).read(issueRequest)).body, rawIssue.body)
  await assert.rejects(fake({ ...rawIssue, pull_request: {} }).read(issueRequest), { code: 'not-found' })
  await assert.rejects(fake({ ...rawIssue, number: 9 }).read(issueRequest), { code: 'gh-bad-json' })
  await assert.rejects(fake({ ...rawPr, head: { sha: 'bad' } }).read({ op: 'detail', ...pr }), { code: 'gh-bad-json' })
  const moved = { ...rawIssue, repository_url: 'https://github.example.org/api/v3/repos/another/project' }
  await assert.rejects(fake(moved).read(issueRequest), { code: 'conflict' })
  await assert.rejects(fake({ total_count: 1, items: [moved] }).read(list), { code: 'conflict' })
  await assert.rejects(fake({ total_count: 1, items: [rawIssue] }).read({ ...list, kind: 'pr' }), { code: 'not-found' })
})

test('shortened or redacted bodies are flagged, preserving Unicode and ordinary Markdown', async () => {
  for (const [body, expected, truncated] of [
    [null, '', false], ['***\n', '***\n', false], ['[REDACTED]', '[REDACTED]', true],
    ['a'.repeat(65_535) + '🧪', 'a'.repeat(65_535), true],
  ]) {
    const detail = await fake({ ...rawIssue, body }).read({ op: 'detail', ...issue })
    assert.equal(detail.body, expected)
    assert.equal(detail.truncated, truncated)
  }
})

test('reads conversation comments, reviews and inline comments from distinct endpoints on demand', async () => {
  const data = { id: 10, user: { login: 'helper[bot]' }, body: 'Note', created_at: stamp }
  const common = { id: 10, author: 'helper[bot]', body: 'Note', truncated: false, createdAt: stamp }
  for (const [section, path, extra, projection] of [
    ['comments', 'issues/42/comments', {}, {}],
    ['reviews', 'pulls/42/reviews', { state: 'APPROVED', created_at: null, submitted_at: stamp }, { state: 'APPROVED' }],
    ['inline', 'pulls/42/comments', { path: 'a.ts', line: 2, original_line: 1 }, { path: 'a.ts', line: 2 }],
  ]) {
    const client = fake([{ ...data, ...extra }])
    assert.deepEqual(await client.read({ op: 'notes', ...pr, page: 2, section }), { items: [{ ...common, ...projection }], more: false })
    assert.deepEqual(client.calls, ['repos/sample/widgets/' + path + '?per_page=20&page=2'])
  }
})

test('PR files distinguish missing patches from bounded text, including renames', async () => {
  const renamed = { filename: 'new', previous_filename: 'old', status: 'renamed', additions: 1, deletions: 1 }
  const binary = { filename: 'b.png', status: 'added', additions: 0, deletions: 0 }
  const client = fake([{ ...renamed, patch: '+'.repeat(60_001) }, binary])
  const { items, more } = await client.read({ op: 'files', ...pr, page: 1 })
  assert.equal(more, false)
  assert.equal(items[0].patch.length, 60_000)
  assert.equal(items[0].truncated, true)
  assert.equal(items[0].previous, 'old')
  assert.equal(items[1].patch, null)
  assert.equal(items[1].truncated, false)
  assert.deepEqual(client.calls, ['repos/sample/widgets/pulls/42/files?per_page=10&page=1'])
})

test('assignment lists project only labels and logins', async () => {
  for (const [op, data, name] of [['labels', { name: 'ux', url: 'hidden' }, 'ux'], ['assignees', { login: 'guest' }, 'guest']]) {
    const client = fake([data])
    const page = await client.read({ op, repo, page: 1 })
    assert.deepEqual(page, { items: [name], more: false })
    assert.deepEqual(client.calls, ['repos/sample/widgets/' + op + '?per_page=50&page=1'])
  }
})

test('checks respect the configured host, keep pending/failure JSON and discard unsafe links', async () => {
  const request = { op: 'checks', ...pr }
  for (const [code, bucket] of [[8, 'pending'], [1, 'fail'], [0, 'skipping']]) {
    const data = { name: 'build', state: 'QUEUED', bucket, workflow: 'Test', link: 'https://ci.example.org/1' }
    const client = fake({ code, stdout: JSON.stringify([data]), stderr: '' })
    assert.deepEqual(await client.read(request), [data])
    assert.deepEqual(client.calls, [['pr', 'checks', '42', '--repo', 'github.example.org/sample/widgets', '--json', 'name,workflow,state,bucket,link']])
  }
  for (const state of ['NEUTRAL', 'SKIPPED']) {
    const cli = fake({ code: 0, stderr: '', stdout: JSON.stringify([{ name: 'skipped', state, bucket: 'pass' }]) })
    assert.equal((await cli.read(request))[0].bucket, 'skipping')
  }
  const links = ['javascript:alert(1)', 'http://example.net', 'https://user:secret@ci.example.net/', 'https://site.com/?token=opaque']
  const checks = links.map(link => ({ name: 'Test', state: 'NEW', link, bucket: 'unrecognized' }))
  const result = await fake({ code: 0, stdout: JSON.stringify(checks), stderr: '' }).read(request)
  for (const item of result) assert.deepEqual(item, { name: 'Test', state: 'NEW', workflow: '', bucket: 'unknown' })
})

test('no checks, permission errors, cancellation and malformed data are distinguishable', async () => {
  const checks = { op: 'checks', ...pr }
  const cli = (stderr, stdout = '', code = 1) => fake({ code, stdout, stderr }).read(checks)
  assert.deepEqual(await cli("no checks reported on the 'feature/x' branch\n"), [])
  await assert.rejects(cli('gh: HTTP 403', '[]'), { code: 'forbidden' })
  await assert.rejects(cli('', '[', 0), { code: 'gh-bad-json' })
  await assert.rejects(fake(new GhError('cancelled', 'Cancelled')).read(list), { code: 'cancelled' })
  await assert.rejects(fake({ items: 'error', total_count: 0 }).read(list), { code: 'gh-bad-json' })
})

test('thread cursor uses a fixed query and preserves the original line', async () => {
  const request = { op: 'threads', ...pr, cursor: 'abc=' }
  const result = await readGitHub(request, {}, { async graphql(query, variables) {
    assert.doesNotMatch(query, /mutation/iu)
    assert.equal(variables.after, request.cursor)
    return { repository: { pullRequest: { reviewThreads: {
      nodes: [{ id: 'id', isResolved: false, isOutdated: true, line: null, originalLine: 8, path: 'a',
        comments: { nodes: [], pageInfo: { hasNextPage: false } } }],
      pageInfo: { hasNextPage: true, endCursor: 'def=' },
    } } } }
  } })
  assert.equal(result.items[0].line, 8)
  assert.equal(result.next, 'def=')
  await assert.rejects(readGitHub({ ...request, cursor: 'a b' }, {}, {}), { code: 'validation' })
})

test('history changes remain distinct and comparison page two has no file list', async () => {
  const query = { op: 'compare', repo, base: 'a'.repeat(40), head: 'b'.repeat(40), page: 2 }
  for (const status of ['behind', 'diverged']) {
    const r = await readGitHub(query, {}, { api: async () => ({ status, total_commits: 0, commits: [] }) })
    assert.equal(r.status, status)
    assert.deepEqual(r.files, [])
  }
  await assert.rejects(readGitHub({ ...pr, op: 'commits', page: 11 }, {}, {}), { code: 'validation' })
})
