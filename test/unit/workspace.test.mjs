import assert from 'node:assert/strict'
import { test } from 'node:test'
import { workspaceDirectory } from '../../dist/workspace.js'

function newRegistry(workspaces, environments) {
  return {
    get: id => workspaces[id],
    environments: {
      mainDirectory(id) {
        const environment = environments[id]
        if (!environment) throw new Error('ENVIRONMENT_UNKNOWN')
        return environment.resources[0].path
      },
    },
  }
}

test('new host environments resolve the default environment main directory', () => {
  const registry = newRegistry(
    { 'w1': { defaultEnvironmentId: 'env-1' } },
    { 'env-1': { resources: [{ kind: 'dir', path: 'C:/work/main' }, { kind: 'dir', path: 'C:/work/extra' }] } },
  )
  assert.equal(workspaceDirectory(registry, 'w1'), 'C:/work/main')
})

test('legacy hosts fall back to Workspace.path when no environment API exists', () => {
  assert.equal(workspaceDirectory({ get: id => id === 'legacy' ? { path: 'C:/work/legacy' } : undefined }, 'legacy'), 'C:/work/legacy')
  assert.equal(workspaceDirectory({ get: () => ({ path: 'C:/work/legacy' }), environments: null }, 'legacy'), 'C:/work/legacy')
})

test('new environments win over a stale workspace path and never guess after failure', () => {
  const registry = {
    get: id => ({
      path: 'C:/work/stale',
      defaultEnvironmentId: id === 'missing' ? 'missing-env' : id === 'throws' ? 'throws' : 'env-1',
    }),
    environments: {
      mainDirectory(id) {
        if (id === 'throws') throw new Error('environment unavailable')
        if (id !== 'env-1') throw new Error('ENVIRONMENT_UNKNOWN')
        return 'C:/work/current'
      },
    },
  }
  assert.equal(workspaceDirectory(registry, 'ok'), 'C:/work/current')
  assert.equal(workspaceDirectory(registry, 'missing'), undefined)
  assert.equal(workspaceDirectory(registry, 'throws'), undefined)
})

test('missing, malformed or throwing registries and paths resolve to undefined', () => {
  for (const provider of [undefined, null, {}, { get: 'nope' }, { get: () => { throw new Error('registry unavailable') } }]) {
    assert.equal(workspaceDirectory(provider, 'w1'), undefined)
  }
  const noEnvironment = { get: () => ({ defaultEnvironmentId: 'env-1', path: 'C:/work/fallback' }), environments: {} }
  assert.equal(workspaceDirectory(noEnvironment, 'w1'), undefined)
  const noEnvironmentId = newRegistry({ w1: { path: 'C:/work/fallback' } }, {})
  assert.equal(workspaceDirectory(noEnvironmentId, 'w1'), undefined)
  const blank = newRegistry({ w1: { defaultEnvironmentId: 'env-1' } }, { 'env-1': { resources: [{ kind: 'dir', path: '' }] } })
  assert.equal(workspaceDirectory(blank, 'w1'), undefined)
  assert.equal(workspaceDirectory({ get: () => ({ path: '' }) }, 'w1'), undefined)
  assert.equal(workspaceDirectory({ get: () => undefined }, 'w1'), undefined)
  assert.equal(workspaceDirectory(newRegistry({}, {}), ''), undefined)
})
