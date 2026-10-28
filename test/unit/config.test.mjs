import assert from 'node:assert/strict'
import { test } from 'node:test'
import { resolveConfig } from '../../dist/config.js'

test('defaults target github.com with every auth source', () => {
  const config = resolveConfig(undefined)
  assert.equal(config.host, 'github.com')
  assert.deepEqual(config.authSources, ['stored', 'gh', 'env'])
  assert.equal(config.readOnly, false)
  assert.ok(config.allowedActions.includes('*'))
  assert.ok(config.oauthScopes.includes('repo'))
})

test('host accepts a URL and strips it', () => {
  assert.equal(resolveConfig({ host: 'https://ghe.example.com/' }).host, 'ghe.example.com')
  assert.equal(resolveConfig({ host: '  ' }).host, 'github.com')
})

test('authSources drops unknown values and keeps order', () => {
  assert.deepEqual(resolveConfig({ authSources: ['gh', 'bogus'] }).authSources, ['gh'])
  assert.deepEqual(resolveConfig({ authSources: [] }).authSources, ['stored', 'gh', 'env'])
})

test('numeric limits are clamped and defaults survive bad input', () => {
  assert.equal(resolveConfig({ maxReadChars: 10 }).maxReadChars, 10)
  assert.equal(resolveConfig({ maxReadChars: 10_000_000 }).maxReadChars, 400_000)
  assert.equal(resolveConfig({ commandTimeoutMs: -1 }).commandTimeoutMs, 60_000)
})

test('readOnly and showLoginUi are strict booleans', () => {
  assert.equal(resolveConfig({ readOnly: true }).readOnly, true)
  assert.equal(resolveConfig({ readOnly: 'yes' }).readOnly, false)
  assert.equal(resolveConfig({ showLoginUi: false }).showLoginUi, false)
})

test('allowedActions falls back to the wildcard when empty', () => {
  assert.deepEqual(resolveConfig({ allowedActions: [] }).allowedActions, ['*'])
  assert.deepEqual(resolveConfig({ allowedActions: ['pr.merge'] }).allowedActions, ['pr.merge'])
})
