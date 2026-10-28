import assert from 'node:assert/strict'
import { mkdtemp, readFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { AuthStore, authFilePath } from '../../dist/auth.js'
import { resolveConfig } from '../../dist/config.js'

async function withHome(fn) {
  const home = await mkdtemp(join(tmpdir(), 'dsh-gh-store-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    await fn(home)
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
  }
}

const record = {
  version: 1,
  host: 'github.com',
  login: 'octocat',
  token: 'ghp_abcdefghijklmnopqrstuvwxyz0123456789',
  tokenType: 'pat',
  scopes: ['repo'],
  obtainedAt: '2026-01-01T00:00:00.000Z',
}

test('file store round-trips a record with owner-only permissions', async () => {
  await withHome(async () => {
    const store = new AuthStore(undefined, resolveConfig({ authSources: ['stored'] }))
    assert.equal(await store.load(), null)
    await store.save(record)
    const loaded = await store.load()
    assert.equal(loaded.login, 'octocat')
    assert.equal(loaded.token, record.token)
    assert.deepEqual(loaded.scopes, ['repo'])
    const mode = (await stat(authFilePath())).mode & 0o777
    assert.equal(mode, 0o600)
    await store.clear()
    assert.equal(await store.load(), null)
  })
})

test('the credentials seam takes precedence over the file', async () => {
  await withHome(async () => {
    const records = new Map()
    const credentials = {
      async readRecord(key) { return records.get(key) },
      async modifyRecord(key, mutate) { records.set(key, await mutate(records.get(key))) },
      async deleteRecord(key) { records.delete(key) },
    }
    const store = new AuthStore({ get: (name) => (name === 'credentials' ? credentials : undefined) }, resolveConfig({ authSources: ['stored'] }))
    await store.save({ ...record, login: 'seam-user' })
    assert.equal(records.size, 1)
    assert.equal(records.get('dsh-gh/auth').kind, 'grant')
    assert.equal((await store.load()).login, 'seam-user')
    await store.clear()
    assert.equal(records.size, 0)
  })
})

test('a malformed file is ignored instead of throwing', async () => {
  await withHome(async (home) => {
    const { mkdir, writeFile } = await import('node:fs/promises')
    await mkdir(join(home, '.dsh-gh'), { recursive: true })
    await writeFile(authFilePath(), '{"token": ""}', 'utf8')
    const store = new AuthStore(undefined, resolveConfig({ authSources: ['stored'] }))
    assert.equal(await store.load(), null)
  })
})

test('the file record never contains a refresh token unless one was set', async () => {
  await withHome(async () => {
    const store = new AuthStore(undefined, resolveConfig({ authSources: ['stored'] }))
    await store.save(record)
    const raw = await readFile(authFilePath(), 'utf8')
    assert.equal(raw.includes('refreshToken'), false)
  })
})

test('a login stored under the pre-rename seam key is read and migrated', async () => {
  await withHome(async () => {
    const records = new Map([['dsh-github/auth', { kind: 'grant', payload: record }]])
    const credentials = {
      async readRecord(key) { return records.get(key) },
      async modifyRecord(key, mutate) { records.set(key, await mutate(records.get(key))) },
      async deleteRecord(key) { records.delete(key) },
    }
    const store = new AuthStore({ get: (name) => (name === 'credentials' ? credentials : undefined) }, resolveConfig({ authSources: ['stored'] }))
    assert.equal((await store.load()).login, 'octocat')
    await store.save({ ...record, login: 'renamed' })
    assert.equal(records.has('dsh-github/auth'), false)
    assert.equal(records.get('dsh-gh/auth').payload.login, 'renamed')
  })
})

test('a login stored in the pre-rename file is read and migrated', async () => {
  await withHome(async (home) => {
    const legacyDir = join(home, '.dsh-github')
    const legacyPath = join(legacyDir, 'auth.json')
    const { mkdir, writeFile } = await import('node:fs/promises')
    await mkdir(legacyDir, { recursive: true })
    await writeFile(legacyPath, `${JSON.stringify(record)}\n`, 'utf8')
    const store = new AuthStore(undefined, resolveConfig({ authSources: ['stored'] }))
    assert.equal((await store.load()).login, 'octocat')
    await store.save({ ...record, login: 'renamed' })
    assert.equal(JSON.parse(await readFile(authFilePath(), 'utf8')).login, 'renamed')
    await assert.rejects(stat(legacyPath), { code: 'ENOENT' })
  })
})
