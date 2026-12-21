import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fixture, repo } from './helpers.mjs'

// The actual isolated git transport is exercised by test/unit/git.test.mjs.
test('profile policy blocks push, merge and arbitrary endpoints before the CLI is contacted', async t => {
  const { tools, invoke, fake } = await fixture(t, { allowedActions: ['issue.create'] })
  assert.equal((await invoke('bgh_push_files', { branch: 'main', message: 'Forbidden', files: [{ path: 'main.ts', content: '' }] })).kind, 'deny')
  assert.equal((await invoke('bgh_git_push', { branch: 'main' })).kind, 'deny')
  assert.equal((await invoke('bgh_pr_merge', { number: 131 })).kind, 'deny')
  const exec = { signal: new AbortController().signal }
  assert.equal((await tools.get('bgh_api').execute({ path: 'repos/' + repo, method: 'DELETE' }, exec)).code, 'bad-args')
  assert.equal((await tools.get('bgh_issue_create').execute({ repo, title: 'direct' }, exec)).code, 'approval-required')
  assert.deepEqual(await fake.calls(), [])
})

test('read-only profiles still support browsing, and reject widget writes and workflow dispatch', async t => {
  const { tools, call, fake } = await fixture(t, { readOnly: true })
  assert.equal(tools.has('bgh_git_push'), false)
  const list = await call({ op: 'repos', query: '', page: 1 })
  assert.ok(list.value.items.some(item => item.private))
  const preview = await call({ op: 'preview', mutation: { type: 'newIssue', repo, title: 'Forbidden', body: '' } })
  assert.equal(preview.code, 'read-only')
  const result = await tools.get('bgh_workflow').execute({ repo, action: 'rerun', runId: 123 }, { signal: new AbortController().signal })
  assert.equal(result.code, 'read-only')
  assert.equal((await fake.calls()).filter(c => c.writing).length, 0)
})
