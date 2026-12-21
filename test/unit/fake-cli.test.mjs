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
    const repos = await read({ op: 'repos', query: '', page: 1 })
    assert.ok(repos.items.some(item => item.private))
    assert.ok(repos.items.some(item => !item.private))
    const matches = await read({ op: 'repos', query: 'harb', page: 1 })
    assert.equal(matches.items[0].name, repo)
    const all = await read(list)
    assert.ok(all.items.length >= 8)
    assert.equal(all.items[0].number, 128)
    const assigned = await read({ ...list, query: '会话', filter: 'assigned', sort: 'comments' })
    assert.deepEqual(assigned.items.map(item => item.number), [128])
    const reviews = await read({ ...list, kind: 'pr', filter: 'review' })
    assert.deepEqual(reviews.items.map(item => item.number), [132, 131])
  })

  await t.test('pull request checks, patches, review comments and CLI projections', async () => {
    const target = { repo, kind: 'pr', number: 132 }
    const checks = await read({ op: 'checks', ...target })
    assert.ok(checks.some(check => check.bucket === 'fail'))
    assert.ok((await read({ op: 'checks', ...target, number: 131 })).every(check => check.bucket === 'pass'))
    assert.ok((await read({ op: 'checks', ...target, number: 130 })).some(check => check.bucket === 'pending'))
    const files = await read({ op: 'files', ...target, page: 1 })
    assert.ok(files.items[0].patch.includes('@@'))
    for (const section of ['comments', 'reviews', 'inline']) {
      const notes = await read({ op: 'notes', ...target, section, page: 1 })
      assert.ok(notes.items.length)
    }
    const pr = await ghJson(['pr', 'view', '131', '-R', repo, '--json', 'headRefOid'])
    assert.equal(pr.headRefOid, 'a'.repeat(40))
    const q = 'repo:' + repo + ' is:issue sort:updated-desc is:open'
    const data = await ghGraphql('query($q:String!){search(query:$q,type:ISSUE){issueCount}}', { q, limit: 2 })
    assert.equal(data.search.nodes.length, 2)
    assert.equal(data.search.pageInfo.hasNextPage, true)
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
    const added = await write({ type: 'newPull', repo, title: 'PR', body: 'Fixes #133', head: 'feat/keyboard', base: 'main', draft: false })
    assert.equal(added.number, 134)
    const target = { repo, kind: 'pr', number: 131, sha: 'a'.repeat(40) }
    await write({ type: 'comment', repo, kind: 'pr', number: 131, body: 'Verified.' })
    await write({ type: 'review', ...target, event: 'APPROVE', body: 'Looks good.' })
    await assert.rejects(ghApi(root + '/pulls/131/merge', { method: 'PUT', body: { sha: 'b'.repeat(40) } }), { code: 'conflict' })
    await write({ type: 'merge', ...target, base: 'main', method: 'squash' })
    const prs = await read({ ...list, kind: 'pr', state: 'merged' })
    assert.ok(prs.items.some(item => item.number === 131 && item.state === 'merged'))
    const state = await fixture.read()
    assert.equal(state.projects[repo].reviews[131].at(-1).state, 'APPROVED')
    assert.ok((await fixture.calls()).some(call => call.writing && call.method === 'PUT'))
  })

  await t.test('mode resets, error states, silent metadata denial, changed account and paging', async () => {
    await fixture.reset('signed-out')
    assert.equal((await store.status(undefined, true)).login, null)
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
    assert.equal((await runGh(['unknown', 'command'])).code, 1)
    assert.ok((await fixture.calls()).every(call => !call.writing))
  })
})
