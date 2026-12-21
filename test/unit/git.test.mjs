import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { isBranch, parseRepoFromUrl, preparePush, pushBranch, readWorkspace, runGit } from '../../dist/git.js'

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
  const spawn = childProcess.spawn
  let sent = 0
  // Only the in-test transport is changed. The original target uses the reserved .invalid domain.
  const mock = t.mock.method(childProcess, 'spawn', (file, args, options) => {
    if (!args.includes('push')) return spawn(file, args, options)
    assert.equal(file, 'git')
    assert.notEqual(args[1], cwd)
    assert.deepEqual(args.slice(-3), ['--', 'https://github.invalid/team/project.git', plan.sha + ':refs/heads/main'])
    assert.ok(args.includes('credential.helper=!gh auth git-credential'))
    assert.ok(args.includes('http.followRedirects=false'))
    assert.equal(options.env.GIT_ALLOW_PROTOCOL, 'https')
    assert.equal(options.env.GIT_CONFIG_NOSYSTEM, '1')
    assert.equal(options.env.GIT_CONFIG_GLOBAL, '/dev/null')
    assert.equal(options.env.GIT_ASKPASS, undefined)
    assert.equal(options.env.DSH_GH_TOKEN, undefined)
    assert.equal(options.env.GH_TOKEN, undefined)
    assert.equal(options.env.GITHUB_TOKEN, undefined)
    sent++
    const local = args.slice()
    local[local.length - 2] = destination
    const env = { ...options.env, GIT_ALLOW_PROTOCOL: 'file' }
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
