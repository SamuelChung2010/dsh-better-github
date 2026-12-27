import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import { mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, test } from 'node:test'
import { cloneDestination, cloneRepository } from '../../dist/clone.js'
import { runGit } from '../../dist/git.js'
import { isolateGhEnv } from '../helpers/mock-gh.mjs'

beforeEach(isolateGhEnv)
const repo = 'owner/sample'
const host = 'github.invalid'

async function fixture(t) {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'bgh clone 中文-'))
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 2 }))
  return root
}

async function git(root, ...args) {
  const result = await runGit(root, args)
  assert.equal(result.code, 0, result.stderr)
  return result.stdout.trim()
}

function intercept(t, handler) {
  const mock = t.mock.method(childProcess, 'spawn', handler)
  syncBuiltinESMExports()
  t.after(() => { mock.mock.restore(); syncBuiltinESMExports() })
}

test('clone preview accepts only a plain repository inside a real local directory and makes no changes', async t => {
  const root = await fixture(t)
  for (const bad of ['team/..', 'http://x/y', 't/x/y', 't/.Git', 't/.ssh', 't/foo.', 't/NUL', 't/con.txt', 't/Lpt1', 't/x:y']) {
    await assert.rejects(cloneDestination(root, bad), { code: 'validation' })
  }
  for (const bad of [
    '', 'relative', root + '/../folder', root + '/.', root + '/.git', root + '/missing',
    root + '/\u202estate', '//server/share', '\\\\?\\C:\\Windows', '\\\\.\\device', 'C:folder',
  ]) await assert.rejects(cloneDestination(bad, repo), { code: 'clone-root' })
  const target = await cloneDestination(root, repo)
  assert.equal(target, join(root, 'sample'))
  await assert.rejects(cloneRepository(join(root, 'other'), repo, { host }), { code: 'validation' })
  await assert.rejects(cloneRepository(target, repo, { host, signal: AbortSignal.abort() }), { code: 'cancelled' })
  assert.deepEqual(await readdir(root), [])
})

test('clone rejects linked parents and refuses replacement between preview and confirm', async t => {
  const base = await fixture(t)
  const root = join(base, 'selected')
  const moved = join(base, 'moved')
  await mkdir(root)
  const target = await cloneDestination(root, repo)
  await mkdir(join(root, 'nested'))
  await rename(root, moved)
  await symlink(moved, root, 'junction')
  await assert.rejects(cloneDestination(join(root, 'nested'), repo), { code: 'clone-root' })
  await assert.rejects(cloneRepository(target, repo, { host }), { code: 'clone-root' })
  await symlink(join(moved, 'nested'), join(moved, 'sample'), 'junction')
  await assert.rejects(cloneDestination(moved, repo), { code: 'clone-exists' })
  assert.deepEqual(await readdir(join(moved, 'nested')), [])
})

test('clone refuses an existing target even if empty and never clears files', async t => {
  const root = await fixture(t)
  const target = await cloneDestination(root, repo)
  await mkdir(target)
  await assert.rejects(cloneRepository(target, repo, { host }), { code: 'clone-exists' })
  await writeFile(join(target, 'keep'), 'untouched')
  await assert.rejects(cloneRepository(target, repo, { host }), { code: 'clone-exists' })
  assert.equal(await readFile(join(target, 'keep'), 'utf8'), 'untouched')
})

test('one concurrent clone wins, uses isolated HTTPS and checks out a local Git fixture without storing credentials', async t => {
  const root = await fixture(t)
  const source = join(root, 'source')
  await mkdir(source)
  await git(source, 'init', '--initial-branch=main', '--template=')
  await writeFile(join(source, 'README.md'), 'fixture')
  await git(source, 'add', 'README.md')
  await git(source, '-c', 'user.email=t@example.invalid', '-c', 'user.name=Test', 'commit', '-m', 'fixture')
  const target = await cloneDestination(root, repo)
  await git(root, 'init', '--template=')
  await git(root, 'config', 'url.deny://parent/.insteadOf', source)
  Object.assign(process.env, {
    GH_TOKEN: 'cloud-fixture', GH_ENTERPRISE_TOKEN: 'enterprise-fixture',
    GIT_DIR: root, GIT_CONFIG_COUNT: '1', DSH_API_KEY: 'never-forward',
  })
  const spawn = childProcess.spawn
  let count = 0
  intercept(t, (file, args, options) => {
    assert.equal(file, 'git')
    assert.deepEqual(args.slice(0, 2), ['-C', target])
    assert.deepEqual(args.slice(-3), ['--', 'https://github.invalid/owner/sample.git', '.'])
    for (const arg of ['clone', '--no-local', '--no-recurse-submodules', '--template=', 'core.hooksPath=/dev/null',
      'credential.helper=!gh auth git-credential', 'http.followRedirects=false']) assert.ok(args.includes(arg))
    assert.equal(options.env.GIT_CEILING_DIRECTORIES, root)
    assert.equal(options.env.GIT_CONFIG_NOSYSTEM, '1')
    assert.equal(options.env.GIT_CONFIG_GLOBAL, '/dev/null')
    assert.equal(options.env.GIT_ALLOW_PROTOCOL, 'https')
    assert.equal(options.env.GH_ENTERPRISE_TOKEN, 'enterprise-fixture')
    for (const key of ['GH_TOKEN', 'GIT_DIR', 'GIT_CONFIG_COUNT', 'DSH_API_KEY']) assert.equal(options.env[key], undefined)
    // The only transport available to the real Git subprocess is our local fixture.
    const local = args.slice()
    local[local.length - 2] = source
    const env = { ...options.env, GIT_ALLOW_PROTOCOL: 'file' }
    delete env.GH_ENTERPRISE_TOKEN
    count++
    return spawn(file, local, { ...options, env })
  })
  const results = await Promise.allSettled([cloneRepository(target, repo, { host }), cloneRepository(target, repo, { host })])
  assert.equal(count, 1)
  assert.deepEqual(results.map(r => r.reason?.code ?? r.status).sort(), ['clone-exists', 'fulfilled'])
  assert.equal(await readFile(join(target, 'README.md'), 'utf8'), 'fixture')
  assert.doesNotMatch(await readFile(join(target, '.git', 'config'), 'utf8'), /credential|enterprise-fixture|cloud-fixture/iu)
})

test('clone transport failures hide diagnostics and do not remove partial user data', async t => {
  const root = await fixture(t)
  const target = await cloneDestination(root, repo)
  const spawn = childProcess.spawn
  intercept(t, () => spawn(process.execPath, ['-e',
    "require('node:fs').writeFileSync('keep', 'fixture'); console.error('PRIVATE'); process.exitCode = 1",
  ], { cwd: target, windowsHide: true }))
  await assert.rejects(cloneRepository(target, repo, { host }), error =>
    error.code === 'clone-failed' && !error.message.includes('PRIVATE') && !error.stderr)
  assert.equal(await readFile(join(target, 'keep'), 'utf8'), 'fixture')
})
