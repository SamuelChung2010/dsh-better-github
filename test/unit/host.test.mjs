import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { apply, name } from '../../dist/index.js'
import { runGit } from '../../dist/git.js'
import { isolateGhEnv, mockGh, signedIn } from '../helpers/mock-gh.mjs'

test.beforeEach(isolateGhEnv)

function host({ prompt = true, connection = true, registry } = {}) {
  const record = { tools: [], sections: [], listeners: new Map(), routes: [], cleanup: [] }
  const get = name => name === 'workspaceRegistry' ? registry : undefined
  const ctx = {
    tools: { register: tool => record.tools.push(tool) },
    get,
    on(event, listener) {
      record.listeners.set(event, listener)
      return () => record.listeners.delete(event)
    },
    effect(fn) { record.cleanup.push(fn()) },
    inject(deps, fn) {
      if (deps[0] === 'connection' && connection) fn({
        get, effect: ctx.effect,
        connection: { fetch: { register: route => record.routes.push(route) } },
      })
      if (deps[0] === 'systemPrompt' && prompt) fn({ systemPrompt: { section: section => record.sections.push(section) } })
      return () => {}
    },
  }
  return { ctx, record, dispose: () => record.cleanup.reverse().forEach(fn => fn?.()) }
}

async function checkout(t, repo, branch = 'main') {
  const cwd = await mkdtemp(join(tmpdir(), 'bgh-host-workspace-'))
  t.after(() => rm(cwd, { recursive: true, force: true, maxRetries: 2 }))
  for (const args of [
    ['init', '--initial-branch=' + branch, '--template='],
    ['remote', 'add', 'origin', 'https://github.com/' + repo + '.git'],
  ]) {
    const result = await runGit(cwd, args)
    assert.equal(result.code, 0, result.stderr)
  }
  return cwd
}

function environmentRegistry({ workspaces = {}, environments = {}, onGet, onMainDirectory } = {}) {
  return {
    get(id) {
      if (onGet) return onGet(id)
      return workspaces[id]
    },
    environments: {
      mainDirectory(id) {
        if (onMainDirectory) return onMainDirectory(id)
        const environment = environments[id]
        if (!environment) throw new Error('ENVIRONMENT_UNKNOWN')
        return environment.resources[0].path
      },
    },
  }
}

function github(t) {
  return mockGh(t, args => {
    if (args[0] === 'auth') return signedIn('lin')
    if (args[0] === 'api' && args[args.indexOf('--method') + 1] === 'GET') {
      const match = /^repos\/([^/]+\/[^/]+)$/u.exec(args[1] ?? '')
      if (match) return { stdout: JSON.stringify({ full_name: match[1] }) }
    }
    return { code: 1, stderr: 'unexpected gh operation' }
  })
}

async function status(record, data = {}) {
  const response = await record.routes[0].fetch(new Request('http://localhost/api/dsh-better-github', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-dsh-better-github': '1' },
    body: JSON.stringify({ data: { op: 'status', ...data }, login: 'lin' }),
  }))
  assert.equal(response.status, 200)
  return response.json()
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

test('new host environment API resolves workspace repo and branch without workspaceDir', async t => {
  const cwd = await checkout(t, 'octo-lab/harbor', 'feat/session-search')
  github(t)
  const registry = environmentRegistry({
    workspaces: { w1: { defaultEnvironmentId: 'env-1' } },
    environments: { 'env-1': { resources: [{ kind: 'dir', path: cwd }] } },
  })
  const { ctx, record, dispose } = host({ registry })
  t.after(dispose)
  apply(ctx)
  const result = await status(record, { workspaceId: 'w1' })
  assert.equal(result.ok, true)
  assert.equal(result.value.login, 'lin')
  assert.deepEqual(result.value.workspace, { repo: 'octo-lab/harbor', branch: 'feat/session-search', remote: 'origin' })
})

test('legacy Workspace.path fallback resolves workspace repo and branch', async t => {
  const cwd = await checkout(t, 'octo-lab/legacy', 'maintenance')
  github(t)
  const registry = { get: id => id === 'legacy' ? { path: cwd } : undefined }
  const { ctx, record, dispose } = host({ registry })
  t.after(dispose)
  apply(ctx)
  const result = await status(record, { workspaceId: 'legacy' })
  assert.equal(result.ok, true)
  assert.deepEqual(result.value.workspace, { repo: 'octo-lab/legacy', branch: 'maintenance', remote: 'origin' })
})

test('switching workspace ids selects that workspace repository and branch', async t => {
  const one = await checkout(t, 'octo-lab/one', 'feat/one')
  const two = await checkout(t, 'octo-lab/two', 'fix/two')
  github(t)
  const registry = environmentRegistry({
    workspaces: {
      w1: { defaultEnvironmentId: 'env-1' },
      w2: { defaultEnvironmentId: 'env-2' },
    },
    environments: {
      'env-1': { resources: [{ kind: 'dir', path: one }] },
      'env-2': { resources: [{ kind: 'dir', path: two }] },
    },
  })
  const { ctx, record, dispose } = host({ registry })
  t.after(dispose)
  apply(ctx)
  for (const [workspaceId, expected] of [
    ['w1', { repo: 'octo-lab/one', branch: 'feat/one', remote: 'origin' }],
    ['w2', { repo: 'octo-lab/two', branch: 'fix/two', remote: 'origin' }],
    ['w1', { repo: 'octo-lab/one', branch: 'feat/one', remote: 'origin' }],
  ]) {
    const result = await status(record, { workspaceId })
    assert.equal(result.ok, true)
    assert.deepEqual(result.value.workspace, expected)
  }
})

test('a multi-directory workspace follows the default environment main directory', async t => {
  const main = await checkout(t, 'octo-lab/main', 'main')
  const secondary = await checkout(t, 'octo-lab/secondary', 'side')
  github(t)
  const registry = environmentRegistry({
    workspaces: {
      w1: { defaultEnvironmentId: 'env-1', path: secondary },
    },
    environments: {
      'env-1': { resources: [{ kind: 'dir', path: main }, { kind: 'dir', path: secondary }] },
    },
  })
  const { ctx, record, dispose } = host({ registry })
  t.after(dispose)
  apply(ctx)
  const result = await status(record, { workspaceId: 'w1' })
  assert.equal(result.ok, true)
  assert.deepEqual(result.value.workspace, { repo: 'octo-lab/main', branch: 'main', remote: 'origin' })
})

test('unresolved workspaces never borrow workspaceDir or a stale path', async t => {
  const fallback = await checkout(t, 'octo-lab/fallback', 'fallback')
  const calls = github(t)
  const registry = {
    get(id) {
      if (id === 'throws-get') throw new Error('registry unavailable')
      if (id === 'missing-env') return { defaultEnvironmentId: 'unknown', path: fallback }
      if (id === 'throws-env') return { defaultEnvironmentId: 'broken', path: fallback }
      return undefined
    },
    environments: {
      mainDirectory(id) {
        if (id === 'broken') throw new Error('environment unavailable')
        throw new Error('ENVIRONMENT_UNKNOWN')
      },
    },
  }
  const { ctx, record, dispose } = host({ registry })
  t.after(dispose)
  apply(ctx, { workspaceDir: fallback })
  for (const workspaceId of ['missing-workspace', 'missing-env', 'throws-env', 'throws-get']) {
    const result = await status(record, { workspaceId })
    assert.equal(result.ok, true)
    assert.equal(result.value.login, 'lin')
    assert.deepEqual(result.value.workspace, { repo: null, branch: null, remote: null }, workspaceId)
  }
  assert.equal(calls.filter(call => call.args[0] === 'api').length, 0)
  const fallbackStatus = await status(record)
  assert.deepEqual(fallbackStatus.value.workspace, { repo: 'octo-lab/fallback', branch: 'fallback', remote: 'origin' })
})

test('a missing workspace registry keeps the status route usable without a repository', async t => {
  github(t)
  const { ctx, record, dispose } = host()
  t.after(dispose)
  apply(ctx, { workspaceDir: await checkout(t, 'octo-lab/unused', 'unused') })
  const result = await status(record, { workspaceId: 'w1' })
  assert.equal(result.ok, true)
  assert.equal(result.value.login, 'lin')
  assert.deepEqual(result.value.workspace, { repo: null, branch: null, remote: null })
})
