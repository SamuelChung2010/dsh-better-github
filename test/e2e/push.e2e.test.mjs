import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ENABLED, REPO, branchName, call, deleteBranch, fixture } from './helpers.mjs'

test('e2e: gh_push_files creates a branch, writes, updates, and deletes files', { skip: !ENABLED }, async () => {
  const fx = await fixture()
  const branch = branchName('push')
  try {
    // 1. Create the branch from main and add a file in one commit.
    const created = await call(fx.tools, 'gh_push_files', {
      repo: REPO,
      branch,
      baseBranch: 'main',
      message: 'e2e: add push.txt',
      files: [{ path: 'e2e/push.txt', content: 'hello from dsh-github\n' }],
    }, fx.exec)
    assert.equal(created.status, 'ok', JSON.stringify(created))
    assert.match(created.commit, /^[0-9a-f]{40}$/)
    assert.equal(created.branch, branch)

    // 2. The file is readable at that branch.
    const read = await call(fx.tools, 'gh_file', { repo: REPO, path: 'e2e/push.txt', ref: branch }, fx.exec)
    assert.equal(read.status, 'ok', JSON.stringify(read))
    assert.equal(read.kind, 'file')
    assert.equal(read.content, 'hello from dsh-github\n')

    // 3. Update the same file.
    const updated = await call(fx.tools, 'gh_push_files', {
      repo: REPO,
      branch,
      message: 'e2e: update push.txt',
      files: [{ path: 'e2e/push.txt', content: 'updated content\n' }],
    }, fx.exec)
    assert.equal(updated.status, 'ok', JSON.stringify(updated))
    const reread = await call(fx.tools, 'gh_file', { repo: REPO, path: 'e2e/push.txt', ref: branch }, fx.exec)
    assert.equal(reread.content, 'updated content\n')

    // 4. Add a second file and delete the first in one commit.
    const mixed = await call(fx.tools, 'gh_push_files', {
      repo: REPO,
      branch,
      message: 'e2e: add second, delete first',
      files: [
        { path: 'e2e/second.txt', content: 'second\n' },
        { path: 'e2e/push.txt', delete: true },
      ],
    }, fx.exec)
    assert.equal(mixed.status, 'ok', JSON.stringify(mixed))

    const deleted = await call(fx.tools, 'gh_file', { repo: REPO, path: 'e2e/push.txt', ref: branch }, fx.exec)
    assert.equal(deleted.status, 'error', 'a deleted path must not read back')
    const second = await call(fx.tools, 'gh_file', { repo: REPO, path: 'e2e/second.txt', ref: branch }, fx.exec)
    assert.equal(second.content, 'second\n')

    // 5. The branch carries exactly the three commits we made.
    const history = await call(fx.tools, 'gh_commit', { action: 'list', repo: REPO, ref: branch, limit: 10 }, fx.exec)
    assert.equal(history.status, 'ok', JSON.stringify(history))
    assert.equal(history.commits[0].message, 'e2e: add second, delete first')
    assert.equal(history.commits[1].message, 'e2e: update push.txt')
    assert.equal(history.commits[2].message, 'e2e: add push.txt')
  } finally {
    await deleteBranch(branch, fx.token)
    fx.restore()
  }
})

test('e2e: gh_push_files refuses an unknown branch without a base', { skip: !ENABLED }, async () => {
  const fx = await fixture()
  try {
    const result = await call(fx.tools, 'gh_push_files', {
      repo: REPO,
      branch: 'e2e/does-not-exist-xyz',
      message: 'should fail',
      files: [{ path: 'nope.txt', content: 'x' }],
    }, fx.exec)
    assert.equal(result.status, 'error')
    assert.equal(result.code, 'no-branch')
    assert.match(result.guidance, /baseBranch/)
  } finally {
    fx.restore()
  }
})
