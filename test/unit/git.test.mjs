import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { parseRepoFromUrl, pushBranch, readWorkspace, runGit } from '../../dist/git.js'

test('parses https, ssh, and scp-style remotes', () => {
  assert.deepEqual(parseRepoFromUrl('https://github.com/cli/cli.git'), { host: 'github.com', repo: 'cli/cli' })
  assert.deepEqual(parseRepoFromUrl('https://github.com/cli/cli'), { host: 'github.com', repo: 'cli/cli' })
  assert.deepEqual(parseRepoFromUrl('git@github.com:cli/cli.git'), { host: 'github.com', repo: 'cli/cli' })
  assert.deepEqual(parseRepoFromUrl('ssh://git@github.com/cli/cli.git'), { host: 'github.com', repo: 'cli/cli' })
  assert.deepEqual(parseRepoFromUrl('https://ghe.example.com/team/repo.git'), { host: 'ghe.example.com', repo: 'team/repo' })
})

test('rejects non-repository remotes', () => {
  assert.equal(parseRepoFromUrl(''), null)
  assert.equal(parseRepoFromUrl('/local/path/repo.git'), null)
  assert.equal(parseRepoFromUrl('https://github.com/cli'), null)
  assert.equal(parseRepoFromUrl('not a url'), null)
})

test('push lands a commit in a local bare remote without exposing the token', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-gh-push-'))
  try {
    const remote = join(root, 'remote.git')
    const work = join(root, 'work')
    await runGit(root, ['init', '--bare', remote])
    await runGit(root, ['init', work])
    await writeFile(join(work, 'README.md'), '# test\n', 'utf8')
    await runGit(work, ['add', 'README.md'])
    await runGit(work, ['-c', 'user.email=test@example.com', '-c', 'user.name=Test', 'commit', '-m', 'init'])
    await runGit(work, ['remote', 'add', 'origin', remote])
    await runGit(work, ['branch', '-M', 'main'])

    const workspace = await readWorkspace(work)
    assert.equal(workspace.branch, 'main')
    assert.equal(workspace.remoteUrl, remote)
    assert.equal(workspace.repo, null, 'a local path is not a GitHub repository')

    const result = await pushBranch({ cwd: work, remote: 'origin', branch: 'main', token: 'ghp_secret_token_value' })
    assert.equal(result.ok, true, result.stderr)
    assert.equal(result.branch, 'main')
    assert.equal(result.stdout.includes('ghp_secret_token_value'), false)
    assert.equal(result.stderr.includes('ghp_secret_token_value'), false)

    const log = await runGit(remote, ['log', '--format=%s', 'main'])
    assert.equal(log.stdout.trim(), 'init')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('push refuses a detached HEAD with guidance', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-gh-detached-'))
  try {
    const remote = join(root, 'remote.git')
    const work = join(root, 'work')
    await runGit(root, ['init', '--bare', remote])
    await runGit(root, ['init', work])
    await writeFile(join(work, 'a.txt'), 'a\n', 'utf8')
    await runGit(work, ['add', 'a.txt'])
    await runGit(work, ['-c', 'user.email=t@e.st', '-c', 'user.name=T', 'commit', '-m', 'one'])
    await runGit(work, ['checkout', '--detach', 'HEAD'])
    const result = await pushBranch({ cwd: work, remote, token: 'x' })
    assert.equal(result.ok, false)
    assert.match(result.stderr, /detached HEAD/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
