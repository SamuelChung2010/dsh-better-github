import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ENABLED, HOST, REPO, call, fixture } from './helpers.mjs'

test('e2e: GitHub credential resolution and login paths', { skip: !ENABLED }, async () => {
  const fx = await fixture()
  try {
    // 1. The `gh` login is a real credential and validates.
    const account = await call(fx.tools, 'gh_account', {}, fx.exec)
    assert.equal(account.status, 'ok', JSON.stringify(account))
    assert.equal(account.connected, true)
    assert.ok(account.login.length > 0)
    assert.equal(account.host, HOST)
    assert.ok(Array.isArray(account.scopes))

    // 2. The stored record resolves back out of the credential store.
    const stored = await fx.store.load()
    assert.equal(stored.login, account.login)
    assert.equal(stored.tokenType, 'gh')
    assert.equal(stored.host, HOST)

    // 3. `resolve()` returns the stored record without re-reading gh.
    const resolved = await fx.store.resolve()
    assert.equal(resolved.source, 'stored')
    assert.equal(resolved.record.token, fx.token)

    // 4. The PAT path stores a validated token and reports the same account.
    const patRecord = {
      version: 1,
      host: HOST,
      login: account.login,
      token: fx.token,
      tokenType: 'pat',
      scopes: account.scopes,
      obtainedAt: new Date().toISOString(),
    }
    await fx.store.save(patRecord)
    fx.store.invalidate()
    const afterPat = await call(fx.tools, 'gh_account', {}, fx.exec)
    assert.equal(afterPat.status, 'ok')
    assert.equal(afterPat.credentialSource, 'stored')
    assert.equal(afterPat.tokenType, 'pat')
  } finally {
    fx.restore()
  }
})

test('e2e: a bad token is rejected with a clear message', { skip: !ENABLED }, async () => {
  const { validateToken } = await import('../../dist/auth.js')
  const check = await validateToken('ghp_not_a_real_token_000000000000000000', HOST)
  assert.equal(check.ok, false)
  assert.equal(check.status, 401)
  assert.match(check.message, /401/)
})

test('e2e: the repository is reachable', { skip: !ENABLED }, async () => {
  const fx = await fixture()
  try {
    const repo = await call(fx.tools, 'gh_repo', { action: 'view', repo: REPO }, fx.exec)
    assert.equal(repo.status, 'ok', JSON.stringify(repo))
    assert.equal(repo.repo, REPO)
    assert.equal(repo.private, true)
    assert.equal(repo.defaultBranch, 'main')
  } finally {
    fx.restore()
  }
})
