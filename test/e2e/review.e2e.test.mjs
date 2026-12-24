import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fixture, repo } from './helpers.mjs'

const pr = { repo, kind: 'pr', number: 132 }

test('thread reads are inert and replies require an approved review', async t => {
  const { call, invoke, fake } = await fixture(t)
  const read = async () => (await call({ ...pr, op: 'threads', cursor: null })).value.items[0]
  const thread = await read()
  assert.match(thread.patch, /filter/u)
  const reply = { number: 132, action: 'reply-thread', threadId: thread.id, body: 'Fixed' }
  assert.notEqual((await invoke('bgh_pr_review', { ...reply, number: 131 }, true)).status, 'ok')
  assert.equal((await invoke('bgh_pr_review', reply)).kind, 'ask')
  assert.equal((await fake.calls()).filter(c => c.writing).length, 0)
  assert.equal((await invoke('bgh_pr_review', reply, true)).status, 'ok')
  assert.equal((await read()).comments.at(-1).body, 'Fixed')
  assert.equal((await fake.calls()).filter(c => c.writing).length, 1)
})

test('PR commit selection and comparison use full hashes without remote writes', async t => {
  const { call, fake } = await fixture(t, { readOnly: true })
  const commits = (await call({ ...pr, op: 'commits', page: 1 })).value.items
  const query = { op: 'compare', repo, page: 1, base: commits[0].sha, head: commits[1].sha }
  const result = (await call(query)).value
  assert.equal(result.status, 'ahead')
  assert.ok(result.files.length)
  assert.equal((await call({ ...query, base: query.head })).value.status, 'identical')
  assert.equal((await call({ ...query, head: 'main' })).code, 'validation')
  assert.equal((await fake.calls()).filter(c => c.writing).length, 0)
})

test('Actions hierarchy is read-only and redacts before returning text', async t => {
  const { call, fake } = await fixture(t, { readOnly: true })
  const first = async data => (await call({ repo, page: 1, ...data })).value.items[0]
  const workflow = await first({ op: 'workflows' })
  const run = await first({ op: 'runs', workflow: workflow.id })
  const job = await first({ op: 'jobs', run: run.id })
  assert.equal(job.steps[1].state, 'failure')
  const log = await call({ repo, op: 'log', job: job.id })
  assert.match(log.value.tail, /REDACTED/u)
  assert.doesNotMatch(log.value.tail, /hidden-test/u)
  assert.equal((await call({ repo, op: 'log', job: 999 })).code, 'expiredLog')
  assert.equal((await call({ repo, op: 'log', job: '--help' })).code, 'validation')
  assert.equal((await fake.calls()).filter(c => c.writing).length, 0)
})

test('branch history accepts only resolved commit hashes', async t => {
  const { call } = await fixture(t)
  const branches = (await call({ repo, op: 'branches', page: 1 })).value.items
  const query = { repo, op: 'history', page: 1, sha: branches[1].sha }
  assert.equal((await call(query)).value.items[0].sha, query.sha)
  assert.equal((await call({ ...query, sha: 'main&per_page=900' })).code, 'validation')
})

test('thread operations cannot bypass the action allowlist', async t => {
  const { call, invoke, fake } = await fixture(t, { allowedActions: ['issue.create'] })
  const { id } = (await call({ ...pr, op: 'threads', cursor: null })).value.items[0]
  for (const action of ['reply-thread', 'resolve-thread', 'unresolve-thread']) {
    const args = { action, number: pr.number, threadId: id, ...(action === 'reply-thread' ? { body: 'Restricted' } : {}) }
    assert.notEqual((await invoke('bgh_pr_review', args, true)).status, 'ok')
  }
  assert.equal((await fake.calls()).filter(c => c.writing).length, 0)
})
