import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fixture, repo } from './helpers.mjs'

test('code browser follows immutable objects and works in read-only mode without cloning', async t => {
  const { call, fake } = await fixture(t, { readOnly: true })
  const read = async (op, fields) => {
    const result = await call({ op, repo, ...fields })
    assert.ok(result.ok, result.code)
    return result.value
  }
  const { head, branch } = await read('source', { branch: null })
  assert.equal(branch, 'main')
  const root = await read('tree', { sha: head.tree })
  const src = root.entries.find(entry => entry.name === 'src')
  const folder = await read('tree', { sha: src.sha })
  assert.equal(folder.entries[0].name, 'index.ts')
  assert.match((await read('blob', { sha: folder.entries[0].sha })).content, /export const project/u)
  assert.match((await read('readme', { sha: head.sha })).content, /^# Harbor/u)
  const image = await read('image', { sha: head.sha, path: 'assets/demo.gif' })
  assert.equal(image.mime, 'image/gif')
  assert.equal(Buffer.from(image.data, 'base64').toString('ascii', 0, 6), 'GIF89a')
  const feature = await read('source', { branch: 'feat/session-search' })
  assert.notEqual(feature.head.tree, head.tree)
  assert.equal((await read('source', { repo: 'lin/field-notes', branch: null })).head, null)
  assert.equal((await fake.calls()).some(c => c.writing), false)
})
