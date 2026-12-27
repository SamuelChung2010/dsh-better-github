import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readGitHub } from '../../dist/reads.js'

const repo = 'sample/widgets'
const sha = 'a'.repeat(40)
const read = (op, result, fields = {}) => readGitHub({ op, repo, sha, ...fields }, {}, { api: async () => result })
const data = content => ({ sha, encoding: 'base64', content: Buffer.from(content).toString('base64'), size: Buffer.byteLength(content) })

test('source only accepts a branch or a full object ID and cannot take a path or URL', async () => {
  for (const request of [
    { op: 'source', branch: '../main' }, { op: 'tree', sha: 'main' }, { op: 'readme', sha: '-x' },
    { op: 'blob', sha, path: 'secret' }, { op: 'tree', sha, recursive: true },
  ]) await assert.rejects(readGitHub({ repo, ...request }, {}, {}), { code: 'validation' })
  await assert.rejects(read('tree', { sha: 'b'.repeat(40), tree: [] }), { code: 'gh-bad-json' })
  await assert.rejects(read('tree', { sha, tree: [{ type: 'blob', sha, path: '..' }] }), { code: 'gh-bad-json' })
})

test('tree lists folders first and keeps symlinks and submodules inert', async () => {
  const tree = [
    { path: 'file.txt', type: 'blob', sha, size: 4 },
    { path: 'alias', type: 'blob', mode: '120000', sha },
    { path: 'z', type: 'tree', sha }, { path: 'lib', type: 'commit', sha },
  ]
  assert.deepEqual((await read('tree', { sha, tree })).entries.map(e => e.kind), ['folder', 'symlink', 'file', 'submodule'])
})

test('image lookup uses only a pinned repo expression, then a size-checked blob', async () => {
  const request = { op: 'image', repo, sha, path: 'docs/演示 1.gif' }
  for (const path of ['', '/x', 'a//b', 'a/../b', './a', 'a\\b', 'a\0b', 'https://example.org', 'file:x', 'a'.repeat(2049)]) {
    await assert.rejects(readGitHub({ ...request, path }, {}, {}), { code: 'validation' })
  }
  await assert.rejects(readGitHub({ ...request, sha: 'main' }, {}, {}), { code: 'validation' })
  const lookup = (buffer, overrides = {}) => readGitHub(request, {}, {
    graphql: async (_, variables) => {
      assert.deepEqual(variables, { owner: 'sample', name: 'widgets', expression: sha + ':' + request.path })
      return { repository: { object: { oid: sha, byteSize: buffer.length, ...overrides } } }
    },
    api: async path => {
      assert.equal(path, 'repos/' + repo + '/git/blobs/' + sha)
      return { ...data(buffer), download_url: 'hidden' }
    },
  })
  for (const [header, type] of [['GIF87a', 'gif'], ['GIF89a', 'gif'], ['\x89PNG\r\n\x1a\n', 'png'],
    ['\xff\xd8\xff', 'jpeg'], ['RIFF1234WEBP', 'webp'], ['<?xml version="1.0"?><svg width="1"></svg>', 'svg+xml']]) {
    const buffer = Buffer.from(header, 'latin1')
    assert.deepEqual(await lookup(buffer), { mime: 'image/' + type, data: buffer.toString('base64') })
  }
  assert.equal(await lookup(Buffer.from('GIF89a'), { byteSize: 12 * 1024 * 1024 + 1 }), null)
  assert.equal(await lookup(Buffer.from('GIF89a'), { oid: '../x' }), null)
  assert.equal(await lookup(Buffer.from('<html><script>alert()</script></html>')), null)
  await assert.rejects(lookup(Buffer.from('GIF89a'), { byteSize: 42 }), { code: 'gh-bad-json' })
  assert.equal((await read('readme', { ...data('a'), name: 'README.md', type: 'file', path: 'docs/README.md' })).path, 'docs/README.md')
})

test('blob decoding caps output, redacts embedded credentials, omits binary and unsigned fields', async () => {
  const result = await read('blob', { ...data('ghp_abcdefghijk ' + 'x'.repeat(50000)), url: 'private' })
  assert.equal(result.content.length, 40000)
  assert.equal(result.truncated, true)
  assert.equal(result.url, undefined)
  assert.ok(result.content.startsWith('[REDACTED]'))
  assert.equal((await read('blob', data('a\0b'))).content, null)
  assert.equal((await read('blob', data(Buffer.from([255])))).content, null)
  assert.equal((await read('blob', { sha, size: 1048577 })).content, null)
  assert.deepEqual(await read('readme', { ...data('中文'), name: 'README.md', type: 'file', download_url: 'hidden' }),
    { name: 'README.md', content: '中文', truncated: false })
})
