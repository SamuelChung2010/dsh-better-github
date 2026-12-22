import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, isAbsolute, join } from 'node:path'
import { test } from 'node:test'
import { fixture, repo } from './helpers.mjs'

test('the panel and agent share refreshed gh identity, aborting prepared changes on an account switch', async t => {
  const { fake, call, invoke } = await fixture(t)
  await fake.reset('signed-out')
  const status = () => call({ op: 'status', refresh: true })
  assert.equal((await status()).value.login, null)
  assert.equal((await invoke('bgh_issue', { number: 128 })).code, 'not-connected')
  await fake.reset()
  const connected = (await status()).value
  assert.deepEqual(connected.accounts, ['lin', 'mira'])
  assert.ok(!/token|password|credential/i.test(JSON.stringify(connected)))
  const { ticket } = (await call({ op: 'preview', mutation: { type: 'newIssue', repo, title: 'Example', body: '' } })).value
  await fake.reset('switched')
  const blocked = await call({ op: 'confirm', ticket })
  assert.equal(blocked.code, 'account-changed')
  assert.equal((await status()).value.login, 'mira')
  assert.equal((await fake.calls()).filter(c => c.writing).length, 0)
})

test('a signed-in account with limited permissions gets a partial success, never a duplicated issue', async t => {
  const { fake, call } = await fixture(t)
  await fake.reset('limited')
  const op = { type: 'newIssue', repo, title: 'Search', body: 'Text', labels: ['testing'], assignees: ['lin'] }
  const { ticket } = (await call({ op: 'preview', mutation: op })).value
  const results = await Promise.all([call({ op: 'confirm', ticket }), call({ op: 'confirm', ticket })])
  assert.equal(results.find(r => !r.ok).code, 'expired')
  assert.deepEqual(results.find(r => r.ok).value.ignored.sort(), ['assignees', 'labels'])
  assert.equal((await fake.calls()).filter(c => c.writing).length, 1)
})

test('old remote resolves once per login, refreshes on demand and never changes .git/config', async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'bgh-rename-'))
  t.after(() => rm(cwd, { recursive: true, force: true, maxRetries: 3 }))
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true }).trim()
  const remote = 'https://github.com/octo-lab/old-harbor.git'
  git('init', '--initial-branch=main')
  git('remote', 'add', 'origin', remote)
  // The strict fixture only exposes fake gh and Node. Add just Git after those.
  const gitDir = process.env.PATH.split(delimiter).find(dir => isAbsolute(dir)
    && existsSync(join(dir, process.platform === 'win32' ? 'git.exe' : 'git')))
  assert.ok(gitDir)
  const { fake, call } = await fixture(t, { workspaceDir: cwd })
  process.env.PATH += delimiter + gitDir
  const status = (refresh = false) => call({ op: 'status', refresh })
  const queries = async () => (await fake.calls()).filter(c => c.target === 'repos/octo-lab/old-harbor').length
  assert.equal((await status()).value.workspace.repo, repo)
  assert.equal((await status()).value.workspace.repo, repo)
  assert.equal(await queries(), 1)
  assert.equal((await status(true)).value.workspace.repo, repo)
  assert.equal(await queries(), 2)
  await fake.reset('switched')
  assert.equal((await status()).value.workspace.repo, repo)
  assert.equal(await queries(), 1)
  await fake.reset('signed-out')
  assert.equal((await status()).value.login, null)
  assert.equal(await queries(), 0)
  await fake.reset('network')
  assert.equal((await status(true)).code, 'network')
  assert.equal(await queries(), 0)
  await fake.reset('forbidden')
  assert.equal((await status(true)).value.workspace.repo, 'octo-lab/old-harbor')
  await fake.reset()
  assert.equal((await status()).value.workspace.repo, repo)
  assert.equal(git('config', '--local', 'remote.origin.url'), remote)
  assert.equal((await fake.calls()).some(c => c.writing), false)
})
