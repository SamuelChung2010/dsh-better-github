import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fixture, repo } from './helpers.mjs'

test('the panel and agent share refreshed gh identity, aborting prepared changes on an account switch', async t => {
  const { fake, call, invoke } = await fixture(t)
  await fake.reset('signed-out')
  const status = () => call({ op: 'status', refresh: true })
  assert.equal((await status()).value.login, null)
  assert.equal((await invoke('bgh_issue', { number: 128 })).code, 'not-connected')
  await fake.reset()
  const connected = (await status()).value
  assert.deepEqual(connected.accounts, ['lin', 'mira'])
  assert.ok(!/token|password|credential/i.test(JSON.stringify(connected)))
  const { ticket } = (await call({ op: 'preview', mutation: { type: 'newIssue', repo, title: 'Example', body: '' } })).value
  await fake.reset('switched')
  const blocked = await call({ op: 'confirm', ticket })
  assert.equal(blocked.code, 'account-changed')
  assert.equal((await status()).value.login, 'mira')
  assert.equal((await fake.calls()).filter(c => c.writing).length, 0)
})

test('a signed-in account with limited permissions gets a partial success, never a duplicated issue', async t => {
  const { fake, call } = await fixture(t)
  await fake.reset('limited')
  const op = { type: 'newIssue', repo, title: 'Search', body: 'Text', labels: ['testing'], assignees: ['lin'] }
  const { ticket } = (await call({ op: 'preview', mutation: op })).value
  const results = await Promise.all([call({ op: 'confirm', ticket }), call({ op: 'confirm', ticket })])
  assert.equal(results.find(r => !r.ok).code, 'expired')
  assert.deepEqual(results.find(r => r.ok).value.ignored.sort(), ['assignees', 'labels'])
  assert.equal((await fake.calls()).filter(c => c.writing).length, 1)
})
