import { test } from 'node:test'
import assert from 'node:assert/strict'
import { baselines } from '../../dist/baselines.js'

test('marks are lazy, scoped, serialized, validated and closed across reopen', async () => {
  let saved = [], opens = 0, closes = 0
  const service = { async open(spec) {
    opens++
    assert.throws(() => spec.global.schema.parse([['x', 'no']]))
    return { global: { get: () => spec.global.schema.parse(saved), async set(v) { saved = v } },
      async close() { closes++ } }
  } }
  let marks = baselines(() => service)
  const read = (number, sha, who = 'lin') => marks.access('github.com', who, 'a/b', number, sha, new AbortController().signal)
  assert.equal(opens, 0)
  assert.equal((await read(1)).sha, null)
  assert.deepEqual(saved, [])
  await Promise.all([read(1, 'a'.repeat(40)), read(2, 'b'.repeat(40))])
  await marks.close()
  assert.equal(closes, 1)
  marks = baselines(() => service)
  assert.equal((await read(1)).sha, 'a'.repeat(40))
  assert.equal((await read(1, undefined, 'other')).sha, null)
  assert.equal((await read(2)).sha, 'b'.repeat(40))
  assert.throws(() => read(1, '../bad'))
  await marks.close()
})

test('pinning is per account, bounded and idempotent', async () => {
  let list = []
  const store = baselines(() => ({ open: async () => ({
    global: { get: () => list, set: async updated => { list = updated } }, close: async () => {},
  }) }))
  const pins = (repo, pin, user = 'lin') => store.favorites('github.com', user, repo, pin, new AbortController().signal)
  for (let i = 0; i < 21; i++) await pins('a/b' + i, true)
  assert.equal((await pins('a/b20', true)).length, 20)
  assert.deepEqual(await pins(undefined, undefined, 'other'), [])
  assert.equal((await pins('a/b20', false))[0], 'a/b19')
  await store.close()
})
