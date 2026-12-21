import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { AuthStore } from '../../dist/auth.js'
import { resolveConfig } from '../../dist/config.js'
import { ghApi, ghGraphql, ghJson, runGh } from '../../dist/gh.js'
import { readGitHub } from '../../dist/reads.js'
import { WritePreviews } from '../../dist/writes.js'
import { createFakeGh } from '../helpers/fake-cli.mjs'
import { isolateGhEnv } from '../helpers/mock-gh.mjs'

const repo = 'octo-lab/harbor'
const root = 'repos/' + repo
const list = { op: 'list', kind: 'issue', repo, filter: 'all', state: 'open', query: '', page: 1, sort: 'updated' }
const read = request => readGitHub(request, { host: 'github.com' })
const searchIssues = async (limit, after = null) => {
  const q = 'repo:' + repo + ' is:issue sort:updated-desc is:open'
  const query = 'query($q:String!,$limit:Int!,$after:String){search(query:$q,type:ISSUE,first:$limit,after:$after){' +
    'issueCount pageInfo{hasNextPage endCursor} nodes{... on Issue{number title state author{login} url createdAt updatedAt ' +
    'labels(first:10){nodes{name} pageInfo{hasNextPage}} assignees(first:10){nodes{login} pageInfo{hasNextPage}}}}}}'
  return (await ghGraphql(query, { q, limit, after })).search
}

test('Windows launcher or POSIX shebang with an isolated GitHub profile', { timeout: 90_000 }, async t => {
  isolateGhEnv(t)
  const dir = await mkdtemp(join(tmpdir(), 'Harbor CLI 测试-'))
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }))
  const fixture = await createFakeGh(dir)
  process.env = fixture.env(process.env, true)
  // Assert the marker before any data calls, with real gh absent from PATH.
  assert.match((await runGh(['--version'])).stdout, /harbor-fixture/u)
  const config = resolveConfig()
  const store = new AuthStore(undefined, config)
  const previews = new WritePreviews(config, store)
  t.after(() => { store.dispose(); previews.dispose() })
  const write = async mutation => {
    const preview = await previews.prepare('lin', mutation, {})
    return previews.confirm('lin', preview.ticket, {})
  }

  await t.test('account, public and private repos, issue search, filter and sort', async () => {
    const account = await store.status()
    assert.deepEqual(account.accounts, ['lin', 'mira'])
    const active = await ghJson(['auth', 'status', '--active', '--hostname', 'github.com', '--json', 'hosts', '--no-refresh'])
    assert.deepEqual(active.hosts['github.com'].map(row => row.login), ['lin'])
    assert.equal('token' in active.hosts['github.com'][0], false)
    const repos = await read({ op: 'repos', query: '', page: 1 })
    assert.ok(repos.items.some(item => item.private))
    assert.ok(repos.items.some(item => !item.private))
    const matches = await read({ op: 'repos', query: 'harb', page: 1 })
    assert.equal(matches.items[0].name, repo)
    const byOwner = await ghApi('search/repositories?q=user:lin+fork:true')
    assert.deepEqual(byOwner.items.map(item => item.full_name), ['lin/field-notes'])
    const all = await read(list)
    assert.ok(all.items.length >= 8)
    assert.equal(all.items[0].number, 128)
    const assigned = await read({ ...list, query: '会话', filter: 'assigned', sort: 'comments' })
    assert.deepEqual(assigned.items.map(item => item.number), [128])
    const reviews = await read({ ...list, kind: 'pr', filter: 'review' })
    assert.deepEqual(reviews.items.map(item => item.number), [132, 131])
    assert.deepEqual((await read({ ...list, kind: 'pr', state: 'merged' })).items.map(item => item.number), [129])
    assert.deepEqual((await read({ ...list, kind: 'pr', state: 'closed' })).items.map(item => item.number), [119])
  })

  await t.test('pull request checks, patches, review comments and CLI projections', async () => {
    const target = { repo, kind: 'pr', number: 132 }
    const checks = await read({ op: 'checks', ...target })
    assert.ok(checks.some(check => check.bucket === 'fail'))
    assert.ok((await read({ op: 'checks', ...target, number: 131 })).every(check => check.bucket === 'pass'))
    assert.ok((await read({ op: 'checks', ...target, number: 130 })).some(check => check.bucket === 'pending'))
    assert.deepEqual(await read({ op: 'checks', ...target, number: 129 }), [])
    for (const [number, bucket] of [['132', 'fail'], ['130', 'pending']]) {
      const result = await runGh(['pr', 'checks', number, '-R', repo, '--json', 'bucket'])
      assert.equal(result.code, 0)
      assert.deepEqual(JSON.parse(result.stdout)[0], { bucket })
    }
    const files = await read({ op: 'files', ...target, page: 1 })
    assert.ok(files.items[0].patch.includes('@@'))
    for (const section of ['comments', 'reviews', 'inline']) {
      const notes = await read({ op: 'notes', ...target, section, page: 1 })
      assert.ok(notes.items.length)
    }
    const pr = await ghJson(['pr', 'view', '131', '-R', repo, '--json', 'headRefOid'])
    assert.deepEqual(pr, { headRefOid: 'a'.repeat(40) })
    const view = await ghJson(['pr', 'view', '132', '-R', repo, '--json', 'statusCheckRollup'])
    const first = view.statusCheckRollup[0]
    assert.equal(first.__typename, 'CheckRun')
    assert.equal(first.status, 'COMPLETED')
    assert.equal(first.conclusion, 'FAILURE')
    assert.equal(first.detailsUrl, checks[0].link)
    assert.equal('bucket' in first, false)
    const issue = await ghApi(root + '/issues/129')
    assert.ok(issue.pull_request.merged_at)
    assert.equal('head' in issue, false)
    assert.equal('merged' in issue, false)
    const data = await searchIssues(2)
    assert.equal(data.nodes.length, 2)
    assert.equal(data.pageInfo.hasNextPage, true)
    const next = await searchIssues(2, data.pageInfo.endCursor)
    assert.notEqual(data.nodes[0].number, next.nodes[0].number)
  })

  await t.test('issue creation, Unicode markdown, edits, concurrent comments, close and reopen', async () => {
    const title = '🛠 搜索焦点 & --literal'
    const body = '复现步骤\n\n```ts\nconst text = "<file>"\n```'
    const added = await write({ type: 'newIssue', repo, title, body, labels: ['bug'], assignees: ['lin'] })
    assert.deepEqual(added, { number: 133, ignored: [] })
    const target = { repo, kind: 'issue', number: added.number }
    const issue = await read({ op: 'detail', ...target })
    assert.equal(issue.title, title)
    assert.equal(issue.body, body)
    await write({ type: 'edit', ...target, updatedAt: issue.updatedAt, title: 'Edited', labels: [], assignees: ['sam'] })
    const path = root + '/issues/133'
    await Promise.all(['First', '第二条'].map(body => ghApi(path + '/comments', { method: 'POST', body: { body } })))
    const comments = await ghApi(path + '/comments')
    assert.equal(new Set(comments.map(comment => comment.id)).size, 2)
    for (const state of ['closed', 'open']) {
      const value = await ghApi(path, { method: 'PATCH', body: { state } })
      assert.equal(value.state, state)
      assert.equal(value.title, 'Edited')
      assert.deepEqual(value.labels, [])
      assert.deepEqual(value.assignees, [{ login: 'sam' }])
    }
  })

  await t.test('pull request create, comment, review and merge stay local and enforce SHA', async () => {
    await assert.rejects(ghApi(root + '/pulls', {
      method: 'POST', body: { title: 'Duplicate', head: 'feat/session-search', base: 'main' },
    }), { code: 'validation' })
    const added = await write({ type: 'newPull', repo, title: 'PR', body: 'Fixes #133', head: 'feat/keyboard', base: 'main', draft: false })
    assert.equal(added.number, 134)
    const detail = await ghApi(root + '/pulls/134')
    assert.equal(detail.head.label, 'octo-lab:feat/keyboard')
    assert.equal(detail.head.repo.full_name, repo)
    assert.equal('repository_url' in detail, false)
    await assert.rejects(ghApi(root + '/pulls/134/reviews', { method: 'POST', body: { event: 'APPROVE' } }), { code: 'validation' })
    await assert.rejects(ghApi(root + '/pulls/131/reviews', { method: 'POST', body: { event: 'COMMENT' } }), { code: 'validation' })
    const target = { repo, kind: 'pr', number: 131, sha: 'a'.repeat(40) }
    await write({ type: 'comment', repo, kind: 'pr', number: 131, body: 'Verified.' })
    await write({ type: 'review', ...target, base: 'main', event: 'APPROVE', body: 'Looks good.' })
    const reviewed = await ghJson(['pr', 'view', '131', '-R', repo, '--json', 'reviewDecision,reviewRequests'])
    assert.deepEqual(reviewed, { reviewDecision: 'APPROVED', reviewRequests: [] })
    await assert.rejects(ghApi(root + '/pulls/131/merge', { method: 'PUT', body: { sha: 'b'.repeat(40) } }), { code: 'conflict' })
    await write({ type: 'merge', ...target, base: 'main', method: 'squash' })
    const prs = await read({ ...list, kind: 'pr', state: 'merged' })
    assert.ok(prs.items.some(item => item.number === 131 && item.state === 'merged'))
    const state = await fixture.read()
    assert.equal(state.projects[repo].reviews[131].at(-1).state, 'APPROVED')
    assert.equal(state.projects[repo].reviews[131].at(-1).commit_id, target.sha)
    assert.notEqual(state.projects[repo].items.find(item => item.number === 131).merge_commit_sha, target.sha)
    assert.ok((await fixture.calls()).some(call => call.writing && call.method === 'PUT'))
  })

  await t.test('mode resets, error states, silent metadata denial, changed account and paging', async () => {
    await fixture.reset('signed-out')
    assert.equal((await store.status(undefined, true)).login, null)
    await fixture.reset('expired')
    const expired = await store.status(undefined, true)
    assert.equal(expired.login, null)
    assert.deepEqual(expired.accounts, ['mira'])
    await fixture.reset('network')
    await assert.rejects(store.status(undefined, true), { code: 'network' })
    await fixture.reset('forbidden')
    assert.equal((await store.status(undefined, true)).login, 'lin')
    await assert.rejects(read(list), { code: 'forbidden' })
    await fixture.reset('limited')
    const partial = await write({ type: 'newIssue', repo, title: 'Permissions', body: '', labels: ['bug'] })
    assert.deepEqual(partial.ignored, ['labels'])
    await fixture.reset('switched')
    assert.equal((await store.status(undefined, true)).login, 'mira')
    await fixture.reset('empty')
    assert.equal((await read(list)).items.length, 0)
    await fixture.reset('large')
    const first = await read(list)
    const next = await read({ ...list, page: 2 })
    assert.ok(first.more && first.incomplete)
    assert.equal(first.items.length, 25)
    assert.equal(next.items.length, 25)
    assert.notEqual(first.items[0].number, next.items[0].number)
    assert.equal((await read({ ...list, page: 40 })).more, false)
    await assert.rejects(ghApi('search/issues?q=repo:' + repo + '+is:issue&per_page=25&page=41'), { code: 'validation' })
    let cursor
    const seen = new Set()
    for (let i = 0; i < 10; i++) {
      const page = await searchIssues(100, cursor)
      assert.ok(page.issueCount > 1000)
      assert.equal(page.pageInfo.hasNextPage, i < 9)
      if (i === 0) {
        const labels = page.nodes.find(item => item.number === 200).labels
        assert.equal(labels.nodes.length, 10)
        assert.equal(labels.pageInfo.hasNextPage, true)
      }
      cursor = page.pageInfo.endCursor
      for (const entry of page.nodes) seen.add(entry.number)
    }
    assert.equal(seen.size, 1000)
    const view = await ghJson(['pr', 'view', '132', '-R', repo, '--json', 'statusCheckRollup'])
    const external = view.statusCheckRollup.find(row => row.__typename === 'StatusContext')
    assert.equal(external.context, 'external/smoke')
    assert.equal(external.state, 'PENDING')
    assert.equal(external.targetUrl, 'https://ci.example.invalid/132')
    assert.equal((await runGh(['unknown', 'command'])).code, 1)
    assert.ok((await fixture.calls()).every(call => !call.writing))
  })

  await t.test('GraphQL mutations persist and count as writes, thread reads use opaque cursors', async () => {
    await fixture.reset('large')
    const threads = async after => {
      const query = 'query($owner:String!,$name:String!,$number:Int!,$limit:Int!,$after:String){repository(owner:$owner,name:$name){' +
        'pullRequest(number:$number){reviewThreads(first:$limit,after:$after){pageInfo{hasNextPage endCursor}' +
        'nodes{id isResolved isOutdated path line comments(first:10){pageInfo{hasNextPage} nodes{author{login} body}}}}}}}'
      const data = await ghGraphql(query, { owner: 'octo-lab', name: 'harbor', number: 132, limit: 1, after })
      return data.repository.pullRequest.reviewThreads
    }
    const first = await threads(null)
    const second = await threads(first.pageInfo.endCursor)
    const id = first.nodes[0].id
    assert.equal(first.pageInfo.hasNextPage, true)
    assert.equal(second.pageInfo.hasNextPage, false)
    assert.notEqual(id, second.nodes[0].id)
    const node = await ghGraphql('query($id:ID!){node(id:$id){... on PullRequestReviewThread{pullRequest{number repository{nameWithOwner}}}}}', { id })
    assert.equal(node.node.pullRequest.repository.nameWithOwner, repo)
    for (const mutation of ['resolveReviewThread', 'unresolveReviewThread']) {
      const query = 'mutation($id:ID!){' + mutation + '(input:{threadId:$id}){thread{isResolved}}}'
      const result = await ghGraphql(query, { id })
      assert.equal(result[mutation].thread.isResolved, mutation === 'resolveReviewThread')
      assert.equal((await threads(null)).nodes[0].isResolved, mutation === 'resolveReviewThread')
    }
    const pr = await ghApi(root + '/pulls/132')
    for (const mutation of ['convertPullRequestToDraft', 'markPullRequestReadyForReview']) {
      const query = 'mutation($id:ID!){' + mutation + '(input:{pullRequestId:$id}){pullRequest{isDraft}}}'
      const result = await ghGraphql(query, { id: pr.node_id })
      assert.equal(result[mutation].pullRequest.isDraft, mutation === 'convertPullRequestToDraft')
      assert.equal((await ghApi(root + '/pulls/132')).draft, mutation === 'convertPullRequestToDraft')
    }
    assert.equal((await fixture.calls()).filter(call => call.writing).length, 4)
  })

  await t.test('REST pull request files stop at 3000 including files without patches', async () => {
    await fixture.reset('large-diff')
    const target = { repo, kind: 'pr', number: 132 }
    assert.equal((await read({ op: 'detail', ...target })).pull.files, 3010)
    const last = await read({ op: 'files', ...target, page: 300 })
    assert.equal(last.more, false)
    assert.equal(last.incomplete, true)
    assert.equal(last.items.at(-1).patch, null)
    assert.deepEqual(await ghApi(root + '/pulls/132/files?per_page=100&page=31'), [])
  })
})
