import assert from 'node:assert/strict'
import { test } from 'node:test'
import { resolveConfig } from '../../dist/config.js'
import { isLogin, isRepository } from '../../dist/gh.js'

test('defaults use github.com, require approval and never carry credential options', () => {
  const config = resolveConfig()
  assert.equal(config.host, 'github.com')
  assert.equal(config.readOnly, false)
  assert.deepEqual(config.allowedActions, ['*'])
  assert.deepEqual(resolveConfig({ authSources: ['stored'], tokenEnv: 'OTHER', oauthClientId: 'old' }), config)
})

test('normalizes host roots and rejects protocols, paths, credentials and flags', () => {
  assert.equal(resolveConfig({ host: 'https://GHE.Example.com/' }).host, 'ghe.example.com')
  assert.equal(resolveConfig({ host: '  ' }).host, 'github.com')
  assert.equal(resolveConfig({ host: 'enterprise.intranet' }).host, 'enterprise.intranet')
  for (const host of ['http://github.com', 'https://', 'a@x', 'abc#frag', 'a?b', 'a..b', 'test\\host',
    '-R', 'a.github.com:443', 'github.com/home', 'github.com/../', 'evil\n.example', null, []]) {
    assert.throws(() => resolveConfig({ host }), /hostname/u)
  }
})

test('numeric limits are clamped and defaults survive bad input', () => {
  assert.equal(resolveConfig({ maxReadChars: 10 }).maxReadChars, 10)
  assert.equal(resolveConfig({ maxReadChars: 10_000_000 }).maxReadChars, 400_000)
  assert.equal(resolveConfig({ commandTimeoutMs: -1 }).commandTimeoutMs, 60_000)
  assert.equal(resolveConfig({ commandTimeoutMs: 0.5 }).commandTimeoutMs, 60_000)
  assert.equal(resolveConfig({ commandTimeoutMs: Infinity }).commandTimeoutMs, 60_000)
})

test('misconfigured readOnly cannot silently grant write access', () => {
  assert.equal(resolveConfig({ readOnly: true }).readOnly, true)
  assert.equal(resolveConfig({ readOnly: false }).readOnly, false)
  for (const readOnly of ['yes', 'false', 0, null]) {
    assert.throws(() => resolveConfig({ readOnly }), /readOnly/u)
  }
})

test('empty allowedActions means no writes, malformed lists never grant wildcard permission', () => {
  assert.deepEqual(resolveConfig({ allowedActions: [] }).allowedActions, [])
  assert.deepEqual(resolveConfig({ allowedActions: ['pr.merge', ' pr.merge '] }).allowedActions, ['pr.merge'])
  for (const allowedActions of ['*', [false], [' '], null]) {
    assert.throws(() => resolveConfig({ allowedActions }), /allowedActions/u)
  }
})

test('repository and account validators support bots and managed users without accepting paths or flags', () => {
  assert.ok(isLogin('my-integration[bot]'))
  assert.ok(isLogin('alice_enterprise'))
  assert.ok(isRepository('alice_enterprise/.github'))
  for (const value of ['-alice', 'a/b', 'alice@evil', '', '..', 'alice[bot]/../']) assert.equal(isLogin(value), false)
  for (const value of ['a/.', 'a/..', '--x/y', 'a/b#1', 'a/b.git/..', 'a/b?token=x', 'a[bot]/b', 'a/b/c', 'a:b']) {
    assert.equal(isRepository(value), false)
  }
})
