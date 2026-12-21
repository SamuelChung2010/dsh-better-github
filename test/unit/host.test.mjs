import assert from 'node:assert/strict'
import { test } from 'node:test'
import { apply, name } from '../../dist/index.js'
import { isolateGhEnv, mockGh, signedIn } from '../helpers/mock-gh.mjs'

test.beforeEach(isolateGhEnv)

function host({ prompt = true, connection = true } = {}) {
  const record = { tools: [], sections: [], listeners: new Map(), routes: [], cleanup: [] }
  const ctx = {
    tools: { register: tool => record.tools.push(tool) },
    get: () => undefined,
    on(event, listener) {
      record.listeners.set(event, listener)
      return () => record.listeners.delete(event)
    },
    effect(fn) { record.cleanup.push(fn()) },
    inject(deps, fn) {
      if (deps[0] === 'connection' && connection) fn({
        get: ctx.get, effect: ctx.effect,
        connection: { fetch: { register: route => record.routes.push(route) } },
      })
      if (deps[0] === 'systemPrompt' && prompt) fn({ systemPrompt: { section: section => record.sections.push(section) } })
      return () => {}
    },
  }
  return { ctx, record, dispose: () => record.cleanup.reverse().forEach(fn => fn?.()) }
}

test('registers unique names, one gate, owner-only transport and scoped prompt', () => {
  const { ctx, record, dispose } = host()
  apply(ctx)
  assert.equal(name, 'dsh-better-github')
  assert.equal(new Set(record.tools.map(x => x.name)).size, 20)
  assert.ok(record.tools.every(tool => tool.name.startsWith('bgh_')))
  assert.deepEqual([...record.listeners.keys()], ['tools/pre-execute'])
  assert.equal(record.routes.length, 1)
  const [route] = record.routes
  assert.equal(route.path, '/api/dsh-better-github')
  assert.deepEqual(route.methods, ['POST'])
  assert.equal(route.requestBody, 'streaming')
  assert.equal(record.sections.length, 1)
  assert.equal(record.sections[0].interpolate, false)
  dispose()
  assert.equal(record.listeners.size, 0)
})

test('read-only keeps workflow reads and excludes pure writes', () => {
  const { ctx, record, dispose } = host()
  apply(ctx, { readOnly: true })
  const names = record.tools.map(tool => tool.name)
  assert.equal(names.length, 11)
  assert.ok(names.includes('bgh_workflow') && names.includes('bgh_api'))
  assert.ok(!names.includes('bgh_pr_merge') && !names.includes('bgh_issue_update'))
  assert.equal(record.listeners.size, 0)
  dispose()
})

test('a headless host without connection or prompt still activates', () => {
  const { ctx, record, dispose } = host({ prompt: false, connection: false })
  apply(ctx)
  assert.equal(record.tools.length, 20)
  assert.equal(record.routes.length, 0)
  assert.equal(record.sections.length, 0)
  dispose()
})

test('dispose cancels probes, rejects captured operations and releases subscriptions', async t => {
  const { ctx, record, dispose } = host()
  const calls = mockGh(t, () => signedIn('lin'))
  apply(ctx)
  const status = () => record.routes[0].fetch(new Request('http://localhost/api/dsh-better-github', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-dsh-better-github': '1' },
    body: JSON.stringify({ data: { op: 'status' } }),
  }))
  const ready = await status()
  assert.equal((await ready.json()).value.login, 'lin')
  dispose()
  assert.equal((await status()).status, 503)
  assert.equal(calls.length, 1)
})
