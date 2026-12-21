/**
 * The former custom device flow and PAT path are retired. Authentication is
 * performed in gh itself. These regressions cover that boundary and its errors.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AuthStore } from '../../dist/auth.js'
import { resolveConfig } from '../../dist/config.js'
import { runGh } from '../../dist/gh.js'
import { isolateGhEnv, mockGh, signedIn } from '../helpers/mock-gh.mjs'

test.beforeEach(isolateGhEnv)

test('auth checks never initiate device flow or export credentials', async t => {
  const direct = t.mock.method(globalThis, 'fetch', () => { throw new Error('unexpected fetch') })
  const calls = mockGh(t, () => signedIn())
  await new AuthStore(undefined, resolveConfig()).status()
  for (const args of [['auth', 'login'], ['auth', 'token'], ['auth', 'status', '--show-token'], ['auth', 'status', '-t'], ['auth', 'status', '-at']]) {
    await assert.rejects(runGh(args), { code: 'validation' })
  }
  assert.equal(calls.length, 1)
  assert.equal(direct.mock.callCount(), 0)
})

test('older JSON-capable gh falls back only for the unsupported --no-refresh flag', async t => {
  const calls = mockGh(t, args => args.includes('--no-refresh')
    ? { code: 1, stderr: 'unknown flag: --no-refresh' }
    : signedIn('older'))
  const store = new AuthStore(undefined, resolveConfig())
  const status = await store.status()
  assert.equal(status.login, 'older')
  assert.equal(calls.length, 2)
  assert.deepEqual(calls[0].args.slice(0, -1), calls[1].args)
  await store.status(undefined, true)
  assert.equal(calls.length, 3)
  assert.deepEqual(calls[2].args, calls[1].args)
})

test('a CLI without auth status JSON support prompts an update instead of reporting sign-out', async t => {
  const calls = mockGh(t, () => ({ code: 1, stderr: 'unknown flag: --json' }))
  await assert.rejects(new AuthStore(undefined, resolveConfig()).status(), { code: 'gh-outdated' })
  assert.equal(calls.length, 1)
})

test('zero exit cannot mask an invalid, expired or inactive account', async t => {
  const states = [
    [{ active: false, state: 'success', login: 'inactive' }],
    [{ active: true, state: 'error', login: 'expired', error: 'HTTP 401' }],
    [{ active: true, state: 'refresh_expired', login: 'invalid' }],
    [],
  ]
  mockGh(t, () => ({ stdout: JSON.stringify({ hosts: { 'github.com': states.shift() } }) }))
  while (states.length) assert.equal(await new AuthStore(undefined, resolveConfig()).resolve(), null)
})

test('network, timeout and permissions failures are distinguishable from signed out', async t => {
  const entries = [
    { state: 'timeout' },
    { state: 'error', error: 'Get "https://private.example": dial tcp: no such host' },
    { state: 'error', error: 'HTTP 403: unauthorized resource' },
    { state: 'error', error: 'HTTP 403: secondary rate limit' },
  ]
  const calls = mockGh(t, () => ({ stdout: JSON.stringify({ hosts: { 'github.com': [{ active: true, ...entries.shift() }] } }) }))
  const store = new AuthStore(undefined, resolveConfig())
  for (const code of ['timeout', 'network', 'forbidden', 'rate-limit']) {
    await assert.rejects(store.status(), error => error.code === code && !error.message.includes('private.example'))
  }
  assert.equal(calls.length, 4)
})

test('malformed account responses cannot create a false positive', async t => {
  const replies = ['secret-invalid-json', '{"hosts":null}', '{"hosts":{"github.com":"bad"}}',
    '{"hosts":{"github.com":[{"active":true,"state":"success","login":"--flag"}]}}',
    '{"hosts":{"github.com":[{"active":true},{"active":true}]}}']
  mockGh(t, () => ({ stdout: replies.shift() }))
  const store = new AuthStore(undefined, resolveConfig())
  while (replies.length) await assert.rejects(store.status(), { code: 'gh-bad-json' })
})

test('missing gh is actionable and not cached as a disconnected login', async t => {
  let missing = true
  mockGh(t, () => {
    if (missing) throw Object.assign(new Error('secret path'), { code: 'ENOENT' })
    return signedIn()
  })
  const store = new AuthStore(undefined, resolveConfig())
  await assert.rejects(store.status(), error => error.code === 'gh-missing' && !error.message.includes('secret path'))
  missing = false
  assert.equal((await store.status()).login, 'octocat')
})
