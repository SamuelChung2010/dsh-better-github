import assert from 'node:assert/strict'
import { readdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fixture, repo } from './helpers.mjs'

const preview = (action, fields) => ({ op: 'repoPreview', repo, action, ...fields })
const confirm = ({ ticket }) => ({ op: 'repoConfirm', ticket })
const writes = async fake => (await fake.calls()).filter(c => c.writing).map(c => [c.method, c.target])

test('metadata is batched, bounded and follows the signed-in viewer after starring', async t => {
  const { fake, call } = await fixture(t)
  const stats = repos => call({ op: 'repoStats', repos })
  assert.equal((await stats(Array(26).fill(repo))).code, 'validation')
  assert.equal((await stats(['../invalid'])).code, 'validation')
  const result = (await stats([repo, 'missing/no', 'lin/field-notes'])).value
  assert.equal(result.length, 2)
  assert.equal(result[0].language, 'TypeScript')
  assert.equal(result[0].starred, false)
  assert.equal((await fake.calls()).filter(c => c.target === 'graphql').length, 1)
  await call(confirm((await call(preview('star'))).value))
  const after = (await stats([repo])).value[0]
  assert.equal(after.starred, true)
  assert.equal(after.stars, result[0].stars + 1)
})

test('personal creation binds name, privacy, description and README to one confirmation', async t => {
  const { fake, call } = await fixture(t)
  const creation = { description: 'Example', private: true, autoInit: true }
  const data = preview('create', { repo: 'lin/project', creation })
  for (const change of [{ repo: 'other/project' }, { creation: null }, { creation: { ...creation, extra: true } }]) {
    assert.equal((await call({ ...data, ...change })).code, 'validation')
  }
  const plan = (await call(data)).value
  assert.deepEqual(plan.creation, creation)
  assert.deepEqual(await writes(fake), [])
  assert.equal((await call(confirm(plan))).value.repo, data.repo)
  assert.equal((await call(confirm(plan))).code, 'expired')
  assert.equal((await call(data)).code, 'repo-exists')
  assert.deepEqual(await writes(fake), [['POST', 'user/repos']])
  const created = (await fake.read()).repositories.find(r => r.full_name === data.repo)
  assert.ok(created.private && created.readme && created.description === creation.description)
})

test('repository discovery includes organizations by default and limits owner and public searches', async t => {
  const { fake, call } = await fixture(t)
  const names = async (scope, query = '') => {
    const result = await call({ op: 'repos', query, page: 1, scope })
    assert.ok(result.ok, result.code)
    return result.value.items.map(item => item.name)
  }
  assert.deepEqual(await names(), [repo, 'octo-lab/keel', 'lin/field-notes'])
  assert.deepEqual(await names('mine'), ['lin/field-notes'])
  assert.deepEqual(await names('mine', 'field'), ['lin/field-notes'])
  assert.deepEqual(await names('mine', 'harbor'), [])
  assert.deepEqual(await names('public', 'harbor'), [repo])
  assert.deepEqual(await names('public', 'keel'), [])
  assert.deepEqual(await writes(fake), [])
})

test('GitHub stars use a single-use ticket bound to the observed star state', async t => {
  const { fake, call } = await fixture(t)
  const prepare = async () => (await call(preview('star'))).value
  const star = await prepare()
  const stale = await prepare()
  assert.equal(star.action, 'star')
  assert.equal(star.login, 'lin')
  assert.equal(star.repo, repo)
  assert.deepEqual(await writes(fake), [])
  assert.equal((await call(confirm(star))).value.action, 'star')
  assert.equal((await call(confirm(star))).code, 'expired')
  assert.equal((await call(confirm(stale))).code, 'conflict')
  const unstar = await prepare()
  assert.equal(unstar.action, 'unstar')
  assert.equal((await call(confirm(unstar))).value.action, 'unstar')
  assert.equal((await prepare()).action, 'star')
  assert.deepEqual(await writes(fake), [['PUT', 'user/starred/' + repo], ['DELETE', 'user/starred/' + repo]])
})

test('personal forks reject disabled sources and recheck name collisions before writing', async t => {
  const { fake, call } = await fixture(t)
  for (const source of ['lin/field-notes', 'octo-lab/keel']) {
    assert.equal((await call(preview('fork', { repo: source }))).code, 'fork-disabled')
  }
  const fork = (await call(preview('fork'))).value
  const stale = (await call(preview('fork'))).value
  assert.equal(fork.target, 'lin/harbor')
  assert.deepEqual(await writes(fake), [])
  assert.equal((await call(confirm(fork))).value.target, fork.target)
  assert.equal((await call(confirm(stale))).code, 'fork-exists')
  assert.equal((await call(preview('fork'))).code, 'fork-exists')
  assert.equal((await call({ op: 'repository', repo: fork.target })).value.name, fork.target)
  assert.deepEqual(await writes(fake), [['POST', 'repos/' + repo + '/forks']])
})

test('clone previews do not create a checkout, and dismissed or switched accounts cannot confirm', async t => {
  const { fake, call } = await fixture(t)
  const root = dirname(fake.config)
  const before = await readdir(root)
  const clone = (await call(preview('clone', { root }))).value
  assert.equal(clone.target, join(root, 'harbor'))
  assert.equal((await call({ op: 'dismiss', ticket: clone.ticket })).ok, true)
  assert.deepEqual(await readdir(root), before)
  const star = (await call(preview('star'))).value
  await call({ op: 'dismiss', ticket: star.ticket })
  assert.equal((await call(confirm(star))).code, 'expired')
  const fork = (await call(preview('fork'))).value
  assert.deepEqual(await writes(fake), [])
  await fake.reset('switched')
  assert.equal((await call(confirm(fork))).code, 'account-changed')
  assert.deepEqual(await writes(fake), [])
})

test('read-only mode blocks all repository actions including local clones', async t => {
  const { fake, call } = await fixture(t, { readOnly: true })
  assert.equal((await call(preview('create', { repo: 'lin/another', creation: {
    description: '', private: true, autoInit: false,
  } }))).code, 'read-only')
  for (const action of ['star', 'fork', 'clone']) {
    const fields = action === 'clone' ? { root: dirname(fake.config) } : {}
    assert.equal((await call(preview(action, fields))).code, 'read-only')
  }
  assert.deepEqual(await writes(fake), [])
})

test('repo.star permission never grants unstar, fork, clone, or retargeting on confirmation', async t => {
  const { fake, call } = await fixture(t, { allowedActions: ['repo.star'] })
  assert.equal((await call(preview('fork'))).code, 'read-only')
  assert.equal((await call(preview('clone', { root: dirname(fake.config) }))).code, 'read-only')
  assert.equal((await call(preview('star', { target: 'lin/field-notes' }))).code, 'validation')
  const star = (await call(preview('star'))).value
  assert.equal((await call({ ...confirm(star), repo: 'lin/field-notes' })).code, 'validation')
  assert.equal((await call(confirm(star))).ok, true)
  assert.equal((await call(preview('star'))).code, 'read-only')
  assert.deepEqual(await writes(fake), [['PUT', 'user/starred/' + repo]])
})
