import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import { syncBuiltinESMExports } from 'node:module'
import { dirname } from 'node:path'
import { test } from 'node:test'
import {
  childEnv, ghApi, ghFailure, ghGraphql, ghJson, readRateLimit, redact, runGh,
} from '../../dist/gh.js'
import { isolateGhEnv, mockGh } from '../helpers/mock-gh.mjs'

test.beforeEach(isolateGhEnv)

test('spawns gh directly with an explicit method, host and literal JSON on stdin', async t => {
  const calls = mockGh(t, () => ({ stdout: '{"number":12}' }))
  const body = { title: '中文 / @file --flag', body: '$(echo literal)\n&{}\\', draft: false }
  const value = await ghApi('repos/a/b/pulls', { method: 'POST', host: 'ghe.example.org', body })
  assert.deepEqual(value, { number: 12 })
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0].args, ['api', 'repos/a/b/pulls', '--hostname', 'ghe.example.org', '--method', 'POST', '--input', '-'])
  assert.deepEqual(JSON.parse(calls[0].input), body)
  assert.equal(calls[0].options.cwd, dirname(process.execPath))
  assert.equal(calls[0].options.shell, false)
  assert.equal(calls[0].options.windowsHide, true)
  assert.equal(calls[0].options.env.GH_PROMPT_DISABLED, '1')
})

test('isolates credentials by host without leaking debug flags, repo overrides or unrelated secrets', () => {
  Object.assign(process.env, {
    GH_HOST: 'override.example', GH_REPO: 'org/override', GH_DEBUG: 'api', DEBUG: '1', GIT_ASKPASS: 'program',
    GH_TOKEN: 'cloud-credential', GITHUB_TOKEN: 'other-cloud', GH_ENTERPRISE_TOKEN: 'server-credential',
    GITHUB_ENTERPRISE_TOKEN: 'other-enterprise', MY_AI_KEY: 'private', GH_CONFIG_DIR: 'profile',
  })
  for (const host of ['github.com', 'tenant.ghe.com', 'github.localhost', 'server.example.org']) {
    const env = childEnv(host)
    assert.equal(env.GH_HOST, host)
    assert.equal(env.GH_CONFIG_DIR, 'profile')
    for (const name of ['GH_REPO', 'GH_DEBUG', 'DEBUG', 'GIT_ASKPASS', 'MY_AI_KEY']) assert.equal(env[name], undefined)
    const cloud = host !== 'server.example.org'
    assert.equal(env.GH_TOKEN, cloud ? 'cloud-credential' : undefined)
    assert.equal(env.GITHUB_TOKEN, cloud ? 'other-cloud' : undefined)
    assert.equal(env.GH_ENTERPRISE_TOKEN, cloud ? undefined : 'server-credential')
    assert.equal(env.GITHUB_ENTERPRISE_TOKEN, cloud ? undefined : 'other-enterprise')
    const local = childEnv(host, false)
    for (const name of ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN']) {
      assert.equal(local[name], undefined)
    }
  }
})

test('API rejects URLs, argument injection, traversal and accidental writes before spawning', async t => {
  const calls = mockGh(t, () => ({}))
  for (const path of ['', '/user', '//example.org', 'https://example.org', '--hostname=example.org', 'user\n--verbose',
    'repos/{owner}/{repo}', 'repos/a/b/../../outside', 'repos/a/b/%2e%2e/outside', 'repos/a/b/a%2F..%2Foutside',
    'repos/a/b/%252e%252e/outside', 'repos/a/b/%zz', 'repos/a/b\\..', 'repos/a/b#foo']) {
    await assert.rejects(ghApi(path), { code: 'invalid-path' })
  }
  await assert.rejects(ghApi('user', { method: 'GET', body: {} }), { code: 'validation' })
  await assert.rejects(ghApi('user', { method: 'POST', paginate: true }), { code: 'validation' })
  await assert.rejects(ghApi('user', { method: 'TRACE' }), { code: 'validation' })
  assert.equal(calls.length, 0)
})

test('GET allows encoded refs, compare paths, page parameters and bounded array flattening', async t => {
  const calls = mockGh(t, args => args.includes('--paginate') ? { stdout: '[[1,2],[3]]' } : { stdout: '[1]' })
  assert.deepEqual(await ghApi('repos/a/b/compare/main...feat%2Fnew?page=1&per_page=25'), [1])
  assert.deepEqual(calls[0].args, ['api', 'repos/a/b/compare/main...feat%2Fnew?page=1&per_page=25', '--hostname', 'github.com', '--method', 'GET'])
  assert.equal(calls[0].input, '')
  assert.deepEqual(await ghApi('user/orgs', { paginate: true }), [1, 2, 3])
  assert.ok(calls[1].args.includes('--slurp'))
})

test('GraphQL preserves typed variables without CLI string coercion or path expansion', async t => {
  const calls = mockGh(t, () => ({ stdout: '{"data":{"ok":true}}' }))
  const variables = { number: 4, labels: ['one', 'two'], draft: true, cursor: null, path: '@private-file' }
  const query = 'query($number:Int!){ok}'
  assert.deepEqual(await ghGraphql(query, variables), { ok: true })
  assert.deepEqual(calls[0].args, ['api', 'graphql', '--hostname', 'github.com', '--method', 'POST', '--input', '-'])
  assert.deepEqual(JSON.parse(calls[0].input), { query, variables })
})

test('GraphQL partial results, invalid JSON and server failures never echo response fragments', async t => {
  const results = [
    { stdout: '{"data":{},"errors":[{"message":"PRIVATE"}]}' },
    { stdout: '{"unexpected":"PRIVATE"}' },
    { stdout: 'invalid PRIVATE' },
    { code: 1, stdout: 'PRIVATE', stderr: 'gh: PRIVATE (HTTP 422)' },
    { code: 1, stdout: 'PRIVATE' },
  ]
  mockGh(t, () => results.shift())
  for (const [call, code] of [
    [() => ghGraphql('query{x}'), 'graphql-failed'],
    [() => ghGraphql('query{x}'), 'graphql-failed'],
    [() => ghJson(['repo', 'view']), 'gh-bad-json'],
    [() => ghApi('repos/a/b'), 'validation'],
    [() => ghApi('repos/a/b'), 'api-failed'],
  ]) {
    await assert.rejects(call(), error => error.code === code && !String(error).includes('PRIVATE') && !JSON.stringify(error).includes('PRIVATE'))
  }
})

test('redacts credentials in raw output and removes sensitive fields from JSON', async t => {
  process.env.GH_TOKEN = 'unprefixed-private-value'
  const fake = 'ghp_abcdefghijklmnopqrstuvwxyz0123456789'
  const opaque = 'unprefixed-private-value'
  const nested = {
    login: 'alice', temp_clone_token: 'PRIVATE', repository: { token: 'PRIVATE', accessToken: 'PRIVATE', authToken: 'PRIVATE', id: 1 },
    links: ['https://name:password@example.org/a', 'https://example.org/a?token=supersecret&download=1'],
    message: `credential=${fake} / ${opaque}`,
  }
  mockGh(t, () => ({ stdout: JSON.stringify(nested), stderr: `Bearer ${opaque} ${fake}` }))
  const raw = await runGh(['pr', 'checks'])
  for (const secret of [opaque, fake, 'password', 'supersecret']) {
    assert.equal(raw.stdout.includes(secret), false)
    assert.equal(raw.stderr.includes(secret), false)
  }
  const data = await ghApi('repos/a/b')
  assert.equal(JSON.stringify(data).includes('PRIVATE'), false)
  assert.equal(data.login, 'alice')
  assert.deepEqual(data.repository, { id: 1 })
  assert.equal(redact('Authorization: Basic cGFzc3dvcmQ='), 'Authorization: Basic [REDACTED]')
  assert.equal(redact('Basic authentication'), 'Basic authentication')
})

test('classifies stable errors for UI and agents without passing through proxy paths', () => {
  for (const [message, code] of [
    ['Bad credentials (HTTP 401)', 'not-connected'], ['HTTP 404', 'not-found'],
    ['(HTTP 429)', 'rate-limit'], ['secondary rate limit (HTTP 403)', 'rate-limit'],
    ['pull request not mergeable (HTTP 405)', 'conflict'], ['HTTP 409', 'conflict'],
    ['HTTP 422', 'validation'], ['HTTP 502', 'network'], ['deadline exceeded', 'timeout'],
    ['dial tcp: no such host', 'network'], ['HTTP 403', 'forbidden'], ['unknown', 'gh-failed'],
  ]) {
    const error = ghFailure({ code: 1, stdout: '', stderr: `${message} PRIVATE` })
    assert.equal(error.code, code)
    assert.doesNotMatch(error.message + error.stderr, /PRIVATE/u)
  }
})

test('nonzero checks data, HTTP 204 and rate-limit responses keep their distinct contracts', async t => {
  const replies = [
    { code: 8, stdout: '[{"bucket":"pending"}]' },
    { code: 1, stdout: '[{"bucket":"fail"}]' },
    {},
    { stdout: '{"rate":{"remaining":0,"reset":500}}' },
    { code: 1, stderr: 'HTTP 403' },
  ]
  mockGh(t, () => replies.shift())
  for (const code of [8, 1]) {
    const checks = await runGh(['pr', 'checks'])
    assert.equal(checks.code, code)
    assert.ok(Array.isArray(JSON.parse(checks.stdout)))
  }
  assert.equal(await ghApi('repos/a/b/issues/1/labels/docs', { method: 'DELETE' }), undefined)
  assert.deepEqual(await readRateLimit(), { remaining: 0, resetAt: 500 })
  assert.deepEqual(await readRateLimit(), { remaining: null, resetAt: null })
  await assert.rejects(readRateLimit({ signal: AbortSignal.abort() }), { code: 'cancelled' })
})

test('byte budget counts UTF-8 bytes and rejects overflow in the first chunk', async t => {
  const calls = mockGh(t, () => ({ stdout: '文字' }))
  assert.equal((await runGh(['pr', 'diff'], { maxBytes: 6 })).stdout, '文字')
  await assert.rejects(runGh(['pr', 'diff'], { maxBytes: 5 }), { code: 'output-limit' })
  assert.equal(calls[1].killed, true)
})

test('timeout and cancellation terminate the correct child and release abort listeners', async t => {
  const calls = mockGh(t, () => new Promise(() => {}))
  await assert.rejects(runGh(['pr', 'diff'], { timeoutMs: 5 }), { code: 'timeout' })
  const controller = new AbortController()
  const pending = runGh(['pr', 'diff'], { signal: controller.signal })
  controller.abort()
  await assert.rejects(pending, { code: 'cancelled' })
  await assert.rejects(runGh(['pr', 'diff'], { signal: controller.signal }), { code: 'cancelled' })
  assert.equal(calls.length, 2)
  assert.ok(calls.every(call => call.killed))
})

// Use real pipes and a real child process in these regressions, never a real
// GitHub CLI. The rest of the suite stubs the process for deterministic timing.
function nodeChild(t, script) {
  const spawn = childProcess.spawn
  const mock = t.mock.method(childProcess, 'spawn', (_file, _args, options) =>
    spawn(process.execPath, ['-e', script], options))
  syncBuiltinESMExports()
  t.after(() => { mock.mock.restore(); syncBuiltinESMExports() })
}

test('real child pipes preserve multiline UTF-8 JSON and never execute body strings', async t => {
  nodeChild(t, 'process.stdin.pipe(process.stdout)')
  const body = { title: '本地验证', text: '\n\u0000$(literal) & --hello ' + '字'.repeat(50_000) }
  assert.deepEqual(await ghApi('repos/a/b/issues', { method: 'POST', body }), body)
})

test('child exiting early during a large stdin write is handled without an unhandled EPIPE', async t => {
  nodeChild(t, 'process.exit(1)')
  const result = await runGh(['api', 'user'], { input: 'x'.repeat(4 * 1024 * 1024) })
  assert.equal(result.code, 1)
})

test('streamed logs redact across chunks, ANSI and PEM boundaries', async t => {
  nodeChild(t, `process.stdout.write('-----BEGIN PRIVATE KEY-----\\n' + 'x'.repeat(1024).concat('\\n').repeat(8500))
    process.stdout.write('hidden\\n-----END PRIVATE KEY-----\\nAWS_SECRET_ACCESS_KEY=hidden\\nAKIA1234567890123456\\ngh')
    setTimeout(() => process.stdout.write('p_1234\\x1b[31m5678\\nfinal 👋'), 5)`)
  const result = await runGh(['run', 'view'], { logTailChars: 256 })
  assert.equal(result.truncated, true)
  assert.ok(result.stdout.length <= 256)
  assert.doesNotMatch(result.stdout, /hidden|1234|\x1b|5678/u)
  assert.match(result.stdout, /final 👋$/u)
})
