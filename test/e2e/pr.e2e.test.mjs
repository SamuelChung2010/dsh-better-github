import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fixture, repo } from './helpers.mjs'

test('issue -> agent comment -> PR -> reviewed commit -> merge using only the isolated CLI', async t => {
  const { invoke, call, fake } = await fixture(t)
  const create = { title: 'Handle IME composition', body: 'Test Enter', labels: ['testing'] }
  const ask = await invoke('bgh_issue_create', create)
  assert.equal(ask.kind, 'ask')
  assert.equal((await fake.calls()).filter(c => c.writing).length, 0)
  const changes = async () => (await call({ op: 'status' })).value.changes
  assert.equal(await changes(), 0)
  const issue = await invoke('bgh_issue_create', create, true)
  assert.equal(issue.status, 'ok', JSON.stringify(issue))
  const update = await invoke('bgh_issue_update', { number: issue.number, comment: 'Investigating.', state: 'closed' }, true)
  assert.equal(update.status, 'ok', JSON.stringify(update))
  assert.equal(await changes(), 2)
  const target = { kind: 'issue', number: issue.number, repo }
  assert.equal((await call({ op: 'detail', ...target })).value.state, 'closed')
  assert.equal((await call({ op: 'notes', ...target, page: 1, section: 'comments' })).value.items[0].body, 'Investigating.')
  const pr = await invoke('bgh_pr_create', {
    title: 'Fix input handling', body: 'Closes #' + issue.number, base: 'main', head: 'fix/ime',
  }, true)
  assert.equal(pr.status, 'ok', JSON.stringify(pr))
  const detail = () => call({ op: 'detail', kind: 'pr', repo, number: pr.number })
  const expectedHeadSha = (await detail()).value.pull.sha
  const review = await invoke('bgh_pr_review', { number: pr.number, expectedHeadSha, action: 'comment', body: 'Checked on Windows.' }, true)
  assert.equal(review.status, 'ok', JSON.stringify(review))
  const merged = await invoke('bgh_pr_merge', { number: pr.number, expectedHeadSha, method: 'squash' }, true)
  assert.equal(merged.status, 'ok', JSON.stringify(merged))
  assert.equal((await detail()).value.state, 'merged')
  assert.equal((await fake.calls()).filter(c => c.writing).length, 6)
})
