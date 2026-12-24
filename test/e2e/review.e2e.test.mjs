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
