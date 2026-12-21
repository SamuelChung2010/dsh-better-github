import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { AuthStore } from '../../dist/auth.js'
import { resolveConfig } from '../../dist/config.js'
import { isolateGhEnv, mockGh, signedIn } from '../helpers/mock-gh.mjs'

test.beforeEach(isolateGhEnv)

async function isolatedHome(t) {
  const home = await mkdtemp(join(tmpdir(), 'better-github-test-'))
  t.after(() => rm(home, { force: true, recursive: true }))
  process.env.DSH_HOME = home
  process.env.GH_CONFIG_DIR = join(home, 'gh')
  return home
}

test('no plugin credential files, exports or host grants on any platform including Windows', async t => {
  const home = await isolatedHome(t)
  let credentialReads = 0
  const store = new AuthStore({ get() { credentialReads++ } }, resolveConfig())
  const calls = mockGh(t, () => signedIn())
  assert.deepEqual(await store.resolve(), {
    record: { host: 'github.com', login: 'octocat', scopes: ['repo', 'read:org'] },
    source: 'gh',
  })
  store.invalidate()
  await store.status()
  store.dispose()
  assert.equal(credentialReads, 0)
  assert.deepEqual(await readdir(home, { recursive: true }), [])
  assert.equal(calls.length, 2)
  for (const call of calls) {
    assert.deepEqual(call.args, ['auth', 'status', '--hostname', 'github.com', '--json', 'hosts', '--no-refresh'])
    assert.equal(call.options.env.GH_CONFIG_DIR, join(home, 'gh'))
    assert.equal(call.options.env.GH_HOST, undefined)
    assert.equal(call.input, '')
  }
})

test('legacy plugin credentials are neither reused, overwritten, migrated nor deleted', async t => {
  const home = await isolatedHome(t)
  const old = JSON.stringify({ login: 'legacy', token: 'fixture-private', host: 'github.com', version: 1 })
  const paths = ['.dsh-github', '.dsh-gh'].map(name => join(home, name))
  for (const path of paths) {
    await mkdir(path)
    await writeFile(join(path, 'auth.json'), old)
  }
  const calls = mockGh(t, () => ({ stdout: '{"hosts":{}}' }))
  const store = new AuthStore(undefined, resolveConfig())
  assert.equal(await store.resolve(), null)
  assert.equal(calls.length, 1)
  store.dispose()
  for (const path of paths) assert.equal(await readFile(join(path, 'auth.json'), 'utf8'), old)
})

test('prefer active login, return no keychain paths, refresh tokens or unknown fields', async t => {
  mockGh(t, () => ({ stdout: JSON.stringify({ hosts: {
    'github.com': [
      { active: false, state: 'success', login: 'alice' },
      { active: true, state: 'success', login: 'bob', scopes: 'repo, read:org, invalid;entry', tokenSource: '/private/hosts.yml', token: 'private', refreshToken: 'private' },
      { active: false, state: 'error', login: 'expired' },
    ],
    'other.example': [{ active: true, state: 'success', login: 'outside' }],
  } }) }))
  const store = new AuthStore(undefined, resolveConfig())
  assert.deepEqual(await store.status(), { login: 'bob', source: 'gh', accounts: ['alice', 'bob'], scopes: ['repo', 'read:org'] })
})

test('an environment login takes precedence only on its exact host', async t => {
  process.env.GH_ENTERPRISE_TOKEN = 'enterprise-test-only'
  const host = 'github.example.org'
  const calls = mockGh(t, () => ({ stdout: JSON.stringify({ hosts: {
    [host]: [
      { host, active: true, state: 'success', login: 'deploy[bot]', tokenSource: 'GH_ENTERPRISE_TOKEN' },
      { host, active: false, state: 'success', login: 'deploy[bot]' },
      { host: 'other.org', active: true, state: 'success', login: 'other' },
    ],
  } }) }))
  const store = new AuthStore(undefined, resolveConfig({ host }))
  assert.deepEqual(await store.status(), { login: 'deploy[bot]', source: 'env', accounts: ['deploy[bot]'], scopes: [] })
  assert.equal(calls[0].options.env.GH_HOST, host)
  assert.ok(calls[0].args.includes(host))
  assert.equal(await new AuthStore(undefined, resolveConfig()).resolve(), null)
})

test('cache is short-lived, isolated from callers, refreshable and invalidated after a failed refresh', async t => {
  let now = 1000
  t.mock.method(Date, 'now', () => now)
  const responses = [signedIn('one'), signedIn('two'), signedIn('three'), { code: 1, stderr: 'network unavailable' }, signedIn('four')]
  const calls = mockGh(t, () => responses.shift())
  const store = new AuthStore(undefined, resolveConfig())
  const first = await store.status()
  first.login = 'tampered'
  first.accounts.pop()
  first.scopes.push('write:org')
  assert.deepEqual(await store.status(), { login: 'one', accounts: ['one'], scopes: ['repo', 'read:org'], source: 'gh' })
  assert.equal(calls.length, 1)
  now += 15_001
  assert.equal((await store.status()).login, 'two')
  assert.equal((await store.status(undefined, true)).login, 'three')
  await assert.rejects(store.status(undefined, true), { code: 'network' })
  assert.equal((await store.status()).login, 'four')
  assert.equal(calls.length, 5)
})

test('concurrent callers share one gh process and cancel independently', async t => {
  const wait = Promise.withResolvers()
  const calls = mockGh(t, () => wait.promise)
  const store = new AuthStore(undefined, resolveConfig())
  const controller = new AbortController()
  const first = store.status(controller.signal)
  const remaining = Promise.all(Array.from({ length: 15 }, () => store.resolve()))
  controller.abort()
  await assert.rejects(first, { code: 'cancelled' })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].killed, false)
  wait.resolve(signedIn())
  assert.ok((await remaining).every(entry => entry.record.login === 'octocat'))
})

test('a write confirmation never reuses a probe started before approval', async t => {
  const background = Promise.withResolvers()
  let first = true
  const calls = mockGh(t, () => {
    if (!first) return signedIn('new-account')
    first = false
    return background.promise
  })
  const store = new AuthStore(undefined, resolveConfig())
  const old = store.status()
  const check = store.status(undefined, true)
  background.resolve(signedIn('previous-account'))
  assert.equal((await old).login, 'previous-account')
  assert.equal((await check).login, 'new-account')
  assert.equal(calls.length, 2)
})

test('abort, invalidate and dispose stop orphaned probes and prevent stale cache writes', async t => {
  const calls = mockGh(t, () => new Promise(() => {}))
  const store = new AuthStore(undefined, resolveConfig())
  const controller = new AbortController()
  const first = store.status(controller.signal)
  controller.abort()
  await assert.rejects(first, { code: 'cancelled' })
  await assert.rejects(store.status(controller.signal), { code: 'cancelled' })
  const stale = store.status()
  store.invalidate()
  await assert.rejects(stale, { code: 'cancelled' })
  const last = store.status()
  store.dispose()
  await assert.rejects(last, { code: 'cancelled' })
  await assert.rejects(store.resolve(), { code: 'cancelled' })
  assert.equal(calls.length, 3)
  assert.ok(calls.every(call => call.killed))
})
