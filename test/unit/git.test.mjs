import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { isBranch, parseRepoFromUrl, preparePush, pushBranch, readWorkspace, runGit } from '../../dist/git.js'
import { isolateGhEnv } from '../helpers/mock-gh.mjs'

beforeEach(isolateGhEnv)

const host = 'github.invalid'
const signal = new AbortController().signal
const remote = 'git@github.invalid:team/project.git'

async function git(cwd, ...args) {
  const result = await runGit(cwd, args)
  assert.equal(result.code, 0, result.stderr)
  return result.stdout.trim()
}

async function fixture(t) {
  const cwd = await mkdtemp(join(tmpdir(), 'bgh checkout 中文-'))
  t.after(() => rm(cwd, { recursive: true, force: true, maxRetries: 2 }))
  await git(cwd, 'init', '--initial-branch=main', '--template=')
  return cwd
}

async function checkout(t) {
  const cwd = await fixture(t)
  await writeFile(join(cwd, 'README.md'), 'fixture\n')
  await git(cwd, 'add', 'README.md')
  await git(cwd, '-c', 'user.email=t@example.invalid', '-c', 'user.name=Test', 'commit', '-m', 'fixture')
  await git(cwd, 'remote', 'add', 'origin', remote)
  return cwd
}

test('GitHub remote parsing supports HTTPS, SSH, scp, enterprise hosts and strips credentials', () => {
  for (const url of [
    'https://github.com/cli/cli.git', 'https://github.com/cli/cli/', 'git@GitHub.com:cli/cli.git',
    'ssh://git@github.com/cli/cli.git', 'https://user:fixture@github.com/cli/cli',
  ]) {
    assert.deepEqual(parseRepoFromUrl(url), { host: 'github.com', repo: 'cli/cli' })
  }
  assert.deepEqual(parseRepoFromUrl(remote), { host, repo: 'team/project' })
})

test('local paths, traversal, multiple components and malicious refspecs are rejected', () => {
  for (const url of ['', '/tmp/local/repo.git', 'C:/local/repo.git', 'C:\\local\\repo.git', 'not a URL', 'https://github.com/name',
    'https://github.com/team/../x/y', 'https://github.com/../repo', 'https://github.com/a/b.git?foo=1',
    'https://github.com/a/b\nhttps://github.com/a/b', 'ssh://git@github.com/name/repo/file']) {
    assert.equal(parseRepoFromUrl(url), null, url)
  }
  for (const branch of ['--force', 'a:b', 'refs/../tags', 'a@{b', 'HEAD', 'a.lock', 'a^', 'a/*', '/b', 'a//b', 'x\u202ey', 'branch name']) {
    assert.equal(isBranch(branch), false, branch)
  }
  for (const branch of ['main', 'docs/new-guide', 'fix/中文-1']) assert.equal(isBranch(branch), true)
})

test('workspace selects origin, then upstream, then the only GitHub repository and never returns raw URLs', async t => {
  const cwd = await fixture(t)
  assert.deepEqual(await readWorkspace(cwd), { branch: 'main', repo: null, host: null, remote: null })
  await git(cwd, 'remote', 'add', 'mirror', 'https://user:fixture@github.com/a/b.git')
  await git(cwd, 'remote', 'add', 'origin', remote)
  assert.deepEqual(await readWorkspace(cwd), { branch: 'main', repo: 'a/b', host: 'github.com', remote: 'mirror' })
  assert.deepEqual(await readWorkspace(cwd, signal, host), { branch: 'main', repo: 'team/project', host, remote: 'origin' })
  await git(cwd, 'remote', 'add', 'second', 'https://github.com/other/project.git')
  assert.equal((await readWorkspace(cwd)).repo, null)
  await git(cwd, 'remote', 'add', 'upstream', 'git@github.com:upstream/project.git')
  assert.equal((await readWorkspace(cwd)).repo, 'upstream/project')
  await git(cwd, 'remote', 'set-url', 'origin', 'https://github.com/mine/project.git')
  assert.equal((await readWorkspace(cwd)).repo, 'mine/project')
  await assert.rejects(readWorkspace(cwd, AbortSignal.abort()), { name: 'AbortError' })
})

test('branch names are exact even with matching tags and linked worktrees', async t => {
  const cwd = await checkout(t)
  await git(cwd, 'tag', 'main')
  assert.equal((await readWorkspace(cwd, signal, host)).branch, 'main')
  assert.equal((await preparePush({ cwd, host, signal })).branch, 'main')

  const path = join(cwd, 'linked')
  const branch = 'feat/session-search'
  await git(cwd, 'worktree', 'add', '-b', branch, path, 'refs/heads/main')
  await git(cwd, 'tag', branch)
  assert.deepEqual(await readWorkspace(path, signal, host), { branch, repo: 'team/project', host, remote: 'origin' })
  assert.equal((await preparePush({ cwd: path, host, signal })).branch, branch)
})

test('tags resembling full ref names cannot substitute for a branch or a force-with-lease target', async t => {
  const cwd = await checkout(t)
  await git(cwd, 'tag', 'refs/heads/missing')
  await git(cwd, 'tag', 'refs/remotes/origin/main')
  await assert.rejects(preparePush({ cwd, host, branch: 'missing', signal }), /no commit/u)
  await assert.rejects(preparePush({ cwd, host, force: true, signal }), /tracking/u)
})

test('cancelling a transport also stops its Git child helper', async t => {
  const cwd = await fixture(t)
  // A local alias reproduces the process tree of a transport without a network
  // connection. A surviving child would keep running after Git itself exits.
  await writeFile(join(cwd, 'helper.cjs'), [
    "const { writeFileSync } = require('node:fs')",
    "writeFileSync('helper-ready', String(process.pid))",
    "setTimeout(() => writeFileSync('late-write', ''), 8000)",
  ].join('\n'))
  const controller = new AbortController()
  const result = runGit(cwd, ['-c', 'alias.probe=!node helper.cjs', 'probe'], {
    pushHost: host, signal: controller.signal, timeoutMs: 10_000,
  }).catch(error => error)
  const deadline = Date.now() + 5_000
  while (Date.now() < deadline && !(await readdir(cwd)).includes('helper-ready')) await delay(30)
  controller.abort()
  const aborted = await result
  assert.ok((await readdir(cwd)).includes('helper-ready'), aborted.stderr)
  assert.equal(aborted.name, 'AbortError')
  const pid = Number(await readFile(join(cwd, 'helper-ready'), 'utf8'))
  assert.ok(Number.isSafeInteger(pid) && pid > 0)
  // A process may take a moment to be reaped. Signal 0 only tests existence.
  // A survivor that held Git's pipes until it exited naturally also leaves a marker.
  const running = () => {
    try { process.kill(pid, 0); return true }
    catch (error) { if (error.code === 'ESRCH') return false; throw error }
  }
  const until = Date.now() + 600
  while (running() && Date.now() < until) await delay(20)
  assert.equal(running(), false)
  assert.ok(!(await readdir(cwd)).includes('late-write'))
})

test('push refuses detached HEAD, unknown refs, wrong hosts, arbitrary remotes and insecure push URLs', async t => {
  const cwd = await checkout(t)
  const opts = { cwd, host, signal }
  await git(cwd, 'checkout', '--detach', 'HEAD')
  await assert.rejects(preparePush(opts), /detached HEAD/u)
  await assert.rejects(preparePush({ ...opts, branch: 'missing' }), /no commit/u)
  for (const name of ['unsafe/remote', '--force', 'https://example.invalid/team/repo']) {
    await assert.rejects(preparePush({ ...opts, branch: 'main', remote: name }), /remote name/u)
  }
  for (const url of ['https://another.invalid/team/repo', 'http://github.invalid/team/repo', 'file:///some/path', 'ssh://git@github.invalid:333/team/repo']) {
    await git(cwd, 'remote', 'set-url', '--push', 'origin', url)
    await assert.rejects(preparePush({ ...opts, branch: 'main' }), /push URL/u)
  }
  await git(cwd, 'remote', 'set-url', '--push', 'origin', remote)
  await git(cwd, 'remote', 'set-url', '--add', '--push', 'origin', 'git@github.invalid:second/target.git')
  await assert.rejects(preparePush({ ...opts, branch: 'main' }), /exactly one/u)
})

test('push pins the selected remote, local commit and explicit lease, rejecting any later target change', async t => {
  const cwd = await checkout(t)
  await git(cwd, 'remote', 'add', 'backup', 'https://github.invalid/team/backup.git')
  const opts = { cwd, host, remote: 'backup', signal }
  await assert.rejects(preparePush({ ...opts, force: true }), /tracking/u)
  const sha = await git(cwd, 'rev-parse', 'HEAD')
  await git(cwd, 'update-ref', 'refs/remotes/backup/main', sha)
  const plan = await preparePush({ ...opts, force: true })
  assert.deepEqual(plan, { repo: 'team/backup', host, remote: 'backup', branch: 'main', sha, lease: sha })
  await git(cwd, 'remote', 'set-url', '--push', 'backup', remote)
  await assert.rejects(pushBranch(plan, cwd, signal, 5000), /changed after approval/u)
})

test('isolated push transports one commit to a local bare fixture and leaves hooks/upstream untouched', async t => {
  const cwd = await checkout(t)
  const destination = join(cwd, 'local-bare.git')
  await git(cwd, 'init', '--template=', '--bare', destination)
  const hook = join(cwd, '.git', 'hooks')
  await git(cwd, 'config', 'core.hooksPath', hook)
  await git(cwd, 'config', 'credential.helper', 'fixture-never-used')
  const plan = await preparePush({ cwd, host, signal })
  Object.assign(process.env, {
    GIT_ASKPASS: 'fixture-never-used', GIT_EXEC_PATH: 'fixture-never-used', GIT_CONFIG_COUNT: '1',
    GH_TOKEN: 'fixture-cloud-only', GH_ENTERPRISE_TOKEN: 'fixture-enterprise-only',
    DSH_GH_TOKEN: 'fixture-legacy-never-used', DSH_API_KEY: 'fixture-never-used',
    GH_CONFIG_DIR: 'fixture-config', HTTPS_PROXY: 'https://fixture:password@proxy.invalid',
  })
  const spawn = childProcess.spawn
  let sent = 0
  // Only the in-test transport is changed. The original target uses the reserved .invalid domain.
  const mock = t.mock.method(childProcess, 'spawn', (file, args, options) => {
    assert.equal(file, 'git')
    for (const key of ['GIT_ASKPASS', 'GIT_EXEC_PATH', 'GIT_CONFIG_COUNT', 'DSH_GH_TOKEN', 'DSH_API_KEY', 'GH_TOKEN', 'GITHUB_TOKEN']) {
      assert.equal(options.env[key], undefined, key)
    }
    if (!args.includes('push')) {
      assert.equal(options.env.GH_ENTERPRISE_TOKEN, undefined)
      assert.equal(options.env.GH_CONFIG_DIR, undefined)
      assert.equal(options.env.HTTPS_PROXY, undefined)
      return spawn(file, args, options)
    }
    assert.notEqual(args[1], cwd)
    assert.deepEqual(args.slice(-3), ['--', 'https://github.invalid/team/project.git', plan.sha + ':refs/heads/main'])
    assert.ok(args.includes('credential.helper=!gh auth git-credential'))
    assert.ok(args.includes('http.followRedirects=false'))
    assert.equal(options.env.GIT_ALLOW_PROTOCOL, 'https')
    assert.equal(options.env.GIT_CONFIG_NOSYSTEM, '1')
    assert.equal(options.env.GIT_CONFIG_GLOBAL, '/dev/null')
    assert.equal(options.env.GH_ENTERPRISE_TOKEN, 'fixture-enterprise-only')
    assert.equal(options.env.GH_CONFIG_DIR, 'fixture-config')
    sent++
    const local = args.slice()
    local[local.length - 2] = destination
    const env = { ...options.env, GIT_ALLOW_PROTOCOL: 'file' }
    delete env.HTTPS_PROXY
    delete env.GH_CONFIG_DIR
    delete env.GH_ENTERPRISE_TOKEN
    delete env.GITHUB_ENTERPRISE_TOKEN
    return spawn(file, local, { ...options, env })
  })
  syncBuiltinESMExports()
  t.after(() => { mock.mock.restore(); syncBuiltinESMExports() })
  await pushBranch(plan, cwd, signal, 10_000)
  assert.equal(sent, 1)
  assert.equal(await git(destination, 'rev-parse', 'refs/heads/main'), plan.sha)
  assert.equal((await runGit(cwd, ['config', '--get', 'branch.main.remote'])).code, 1)
})
