import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ENABLED, REPO, branchName, call, deleteBranch, fixture, retry } from './helpers.mjs'

test('e2e: pull request lifecycle — create, read, comment, review, update, merge', { skip: !ENABLED }, async () => {
  const fx = await fixture()
  const branch = branchName('pr')
  let number = 0
  try {
    const pushed = await call(fx.tools, 'gh_push_files', {
      repo: REPO,
      branch,
      baseBranch: 'main',
      message: 'e2e: change for pull request',
      files: [{ path: 'e2e/pr.txt', content: `pr content ${Date.now()}\n` }],
    }, fx.exec)
    assert.equal(pushed.status, 'ok', JSON.stringify(pushed))

    const created = await call(fx.tools, 'gh_pr_create', {
      repo: REPO,
      title: 'e2e: pull request lifecycle',
      body: 'Opened by the dsh-github end-to-end suite.',
      head: branch,
      base: 'main',
    }, fx.exec)
    assert.equal(created.status, 'ok', JSON.stringify(created))
    assert.ok(created.number > 0)
    assert.match(created.url, /^https:\/\/github\.com\//)
    number = created.number

    const view = await call(fx.tools, 'gh_pr', { repo: REPO, number, include: ['metadata', 'files', 'reviews'] }, fx.exec)
    assert.equal(view.status, 'ok', JSON.stringify(view))
    assert.equal(view.pullRequest.title, 'e2e: pull request lifecycle')
    assert.equal(view.pullRequest.base, 'main')
    assert.equal(view.pullRequest.head, branch)
    assert.ok(view.files.some((file) => file.path === 'e2e/pr.txt'), 'the changed file must be listed')
    assert.equal(view.reviews.length, 0)

    const comment = await call(fx.tools, 'gh_pr_comment', { repo: REPO, number, body: 'e2e conversation comment' }, fx.exec)
    assert.equal(comment.status, 'ok', JSON.stringify(comment))
    assert.ok(comment.commentId > 0)

    const review = await call(fx.tools, 'gh_pr_review', { repo: REPO, number, action: 'comment', body: 'e2e review comment' }, fx.exec)
    assert.equal(review.status, 'ok', JSON.stringify(review))
    assert.equal(review.action, 'comment')

    const updated = await call(fx.tools, 'gh_pr_update', { repo: REPO, number, title: 'e2e: pull request lifecycle (updated)' }, fx.exec)
    assert.equal(updated.status, 'ok', JSON.stringify(updated))
    assert.equal(updated.pullRequest.title, 'e2e: pull request lifecycle (updated)')

    const withComments = await call(fx.tools, 'gh_pr', { repo: REPO, number, include: ['comments', 'reviews'] }, fx.exec)
    assert.ok(withComments.comments.some((entry) => entry.body.includes('e2e conversation comment')))
    assert.ok(withComments.reviews.some((entry) => entry.state === 'COMMENTED'))

    // GitHub computes mergeability asynchronously; retry until it reports ok.
    const merged = await retry(() => call(fx.tools, 'gh_pr_merge', { repo: REPO, number, method: 'squash', deleteBranch: true }, fx.exec), { attempts: 10, delayMs: 2_000 })
    assert.equal(merged.status, 'ok', JSON.stringify(merged))
    assert.equal(merged.merged, true)
    assert.match(merged.sha, /^[0-9a-f]{40}$/)

    const after = await call(fx.tools, 'gh_pr', { repo: REPO, number, include: ['metadata'] }, fx.exec)
    assert.equal(after.pullRequest.state, 'MERGED')
  } finally {
    if (number > 0) {
      // Close a PR that failed before merging so the repo stays clean.
      await call(fx.tools, 'gh_pr_update', { repo: REPO, number, state: 'closed' }, fx.exec).catch(() => undefined)
    }
    await deleteBranch(branch, fx.token)
    fx.restore()
  }
})

test('e2e: issue lifecycle — create, read, comment, close', { skip: !ENABLED }, async () => {
  const fx = await fixture()
  let number = 0
  try {
    const created = await call(fx.tools, 'gh_issue_create', {
      repo: REPO,
      title: 'e2e: issue lifecycle',
      body: 'Opened by the dsh-github end-to-end suite.',
      labels: ['e2e'],
    }, fx.exec)
    assert.equal(created.status, 'ok', JSON.stringify(created))
    number = created.number
    assert.ok(number > 0)

    const read = await call(fx.tools, 'gh_issue', { repo: REPO, number }, fx.exec)
    assert.equal(read.status, 'ok', JSON.stringify(read))
    assert.equal(read.issue.title, 'e2e: issue lifecycle')
    assert.deepEqual(read.issue.labels, ['e2e'])

    const updated = await call(fx.tools, 'gh_issue_update', { repo: REPO, number, comment: 'e2e issue comment', state: 'closed' }, fx.exec)
    assert.equal(updated.status, 'ok', JSON.stringify(updated))
    assert.equal(updated.state, 'closed')
    assert.ok(updated.commentId > 0)

    const after = await call(fx.tools, 'gh_issue', { repo: REPO, number }, fx.exec)
    assert.equal(after.issue.state, 'closed')
    assert.ok(after.comments.some((entry) => entry.body.includes('e2e issue comment')))
  } finally {
    if (number > 0) {
      await call(fx.tools, 'gh_issue_update', { repo: REPO, number, state: 'closed' }, fx.exec).catch(() => undefined)
    }
    fx.restore()
  }
})
