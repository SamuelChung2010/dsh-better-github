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
