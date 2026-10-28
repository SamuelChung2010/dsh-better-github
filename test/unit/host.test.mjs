import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { apply } from '../../dist/index.js'

/** A host context that records every registration the plugin makes. */
function fakeHost({ systemPrompt = true, webServer = true } = {}) {
  const record = { tools: [], effects: [], listeners: [], routes: [], sections: [] }
  const ctx = {
    tools: { register: (tool) => record.tools.push(tool) },
    logger: { info() {} },
    on(event, listener) {
      record.listeners.push({ event, listener })
      return () => {}
    },
    effect(fn, label) {
      record.effects.push(label)
      return fn()
    },
    inject(deps, fn) {
      const services = {}
      if (systemPrompt) services.systemPrompt = { section: (section) => record.sections.push(section) }
      if (webServer) services.webServer = { register: (route) => { record.routes.push(route); return () => {} } }
      fn(services)
      return () => {}
    },
  }
  return { ctx, record }
}

test('apply registers the full read/write surface', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-gh-host-'))
  process.env.DSH_HOME = home
  try {
    const { ctx, record } = fakeHost()
    apply(ctx, {})
    assert.equal(record.tools.length, 20)
    assert.equal(record.listeners.length, 1)
    assert.equal(record.listeners[0].event, 'tools/pre-execute')
    assert.equal(record.routes.length, 1)
    assert.equal(record.routes[0].kind, 'prefix')
    assert.equal(record.routes[0].path, '/dsh-gh')
    assert.equal(record.sections.length, 1)
    assert.equal(record.sections[0].name, 'dsh-gh')
    assert.match(record.sections[0].text, /gh_push_files/)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('readOnly keeps the mixed read/write tools, drops pure writes, and registers no gate', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-gh-ro-'))
  process.env.DSH_HOME = home
  try {
    const { ctx, record } = fakeHost()
    apply(ctx, { readOnly: true, authSources: ['stored'] })
    const names = record.tools.map((tool) => tool.name)
    assert.equal(names.length, 11)
    assert.equal(names.includes('gh_push_files'), false)
    assert.equal(names.includes('gh_pr_merge'), false)
    assert.equal(names.includes('gh_pr'), true)
    assert.equal(names.includes('gh_workflow'), true)
    assert.equal(names.includes('gh_api'), true)
    assert.equal(record.listeners.length, 0)

    // Reading CI is still possible; mutating it is refused by the tool itself.
    const signal = new AbortController().signal
    const workflow = record.tools.find((tool) => tool.name === 'gh_workflow')
    const rerun = await workflow.execute({ action: 'rerun', runId: 1 }, { signal })
    assert.equal(rerun.status, 'error')
    assert.equal(rerun.code, 'read-only')
    const logs = await workflow.execute({ action: 'logs', runId: 1 }, { signal })
    assert.equal(logs.code, 'not-connected')

    const api = record.tools.find((tool) => tool.name === 'gh_api')
    const post = await api.execute({ path: 'user', method: 'POST' }, { signal })
    assert.equal(post.code, 'read-only')
    const get = await api.execute({ path: 'user' }, { signal })
    assert.equal(get.code, 'not-connected')
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('showLoginUi false skips the HTTP routes', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-gh-noroutes-'))
  process.env.DSH_HOME = home
  try {
    const { ctx, record } = fakeHost()
    apply(ctx, { showLoginUi: false })
    assert.equal(record.routes.length, 0)
    assert.equal(record.tools.length, 20)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('a host without webServer or systemPrompt still activates', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-gh-bare-'))
  process.env.DSH_HOME = home
  try {
    const { ctx, record } = fakeHost({ systemPrompt: false, webServer: false })
    apply(ctx, {})
    assert.equal(record.tools.length, 20)
    assert.equal(record.routes.length, 0)
    assert.equal(record.sections.length, 0)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})
