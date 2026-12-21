import assert from 'node:assert/strict'
import { test } from 'node:test'
import { actionAllowed, approvalReason, isMutatingCall } from '../../dist/approval.js'
import { resolveConfig } from '../../dist/config.js'
import { agentHost, pr, repo, response, sha } from '../helpers/agent-host.mjs'

test('read-only and explicit action allowlists are enforced at policy and execution', async t => {
  assert.equal(actionAllowed(resolveConfig(), 'pr.merge'), true)
  assert.equal(actionAllowed(resolveConfig({ allowedActions: [] }), 'pr.merge'), false)
  assert.equal(actionAllowed(resolveConfig({ readOnly: true }), 'pr.merge'), false)
  const host = agentHost(t, undefined, { allowedActions: ['issue.create'] })
  const exec = host.execution('bgh_pr_merge', { repo, number: 131 })
  const decision = await host.ask(exec)
  assert.equal(decision.kind, 'deny')
  assert.match(decision.reason, /pr\.merge.*allowedActions/u)
  assert.equal((await host.run(exec)).code, 'action-disabled')
  assert.equal(host.calls.length, 0)
  assert.equal(actionAllowed(host.runtime.config, 'issue.create'), true)
})

test('read-only also blocks mixed writes even if a caller invokes the definition directly', async t => {
  const host = agentHost(t, undefined, { readOnly: true })
  for (const [name, args] of [
    ['bgh_workflow', { repo, action: 'rerun', runId: 42 }],
    ['bgh_workflow', { repo, action: 'dispatch', workflow: 'ci.yml', ref: 'main' }],
    ['bgh_issue_create', { repo, title: 'New issue' }],
  ]) {
    const exec = host.execution(name, args)
    assert.equal((await host.ask(exec)).kind, 'deny')
    assert.equal((await host.run(exec)).code, 'read-only')
  }
  assert.equal(host.calls.length, 0)
})

test('pre-execute leaves upstream gh_* and read calls alone, preserves downstream refusals', async t => {
  const host = agentHost(t)
  const policy = { kind: 'deny', reason: 'host restriction' }
  let count = 0
  const next = async () => { count++; return policy }
  for (const [name, args] of [
    ['gh_pr_merge', { number: 1 }], ['unrelated', {}], ['toString', {}], ['bgh_issue', { number: 4 }],
    ['bgh_workflow', {}], ['bgh_workflow', { action: 'logs' }], ['bgh_api', { path: 'user' }],
    ['bgh_issue_create', { repo, title: 'Example' }],
  ]) {
    assert.equal(await host.ask(host.execution(name, args), next), policy)
  }
  assert.equal(count, 8)
  assert.equal(host.calls.length, 0)
})

test('the native gate localizes clear action, account, destination and changed fields before dispatch', async t => {
  const host = agentHost(t, () => response({ number: 128, html_url: 'https://github.com/' + repo + '/issues/128' }))
  const call = host.execution('bgh_issue_create', { repo, title: 'UI feedback', body: 'fix\nnotes', labels: ['bug'], assignees: ['octocat'] })
  const decision = await host.ask(call)
  assert.equal(decision.kind, 'ask')
  assert.match(decision.reason, /@octocat.*github\.com.*Create issue.*octo-lab\/harbor.*UI feedback.*bug/u)
  assert.ok(decision.reason.includes('fix\\nnotes'))
  assert.match(decision.displayReason.zh, /创建议题.*设置负责人/u)
  assert.equal(decision.displayReason.en, decision.reason)
  assert.equal(host.writes().length, 0)
  const result = await host.run(call)
  assert.equal(result.status, 'ok')
  assert.equal(result.number, 128)
  assert.equal(host.writes().length, 1)
  assert.equal((await host.run(call)).code, 'approval-required')
  assert.equal(host.writes().length, 1)
})

test('identity, exact arguments, runtime and plugin lifetime bind one approval to one dispatch', async t => {
  const host = agentHost(t)
  const ask = async () => {
    const call = host.execution('bgh_issue_create', { repo, title: 'Intent' })
    assert.equal((await host.ask(call)).kind, 'ask')
    return call
  }
  const exec = await ask()
  assert.equal((await host.run({ ...exec })).code, 'approval-required')
  exec.arguments = Object.freeze({ repo, title: 'Different target' })
  assert.equal((await host.run(exec)).code, 'approval-required')
  const changed = await ask()
  host.switchAccount('someone-else')
  assert.equal((await host.run(changed)).code, 'account-changed')
  const disposed = await ask()
  host.dispose()
  assert.equal((await host.run(disposed)).code, 'approval-required')
  assert.equal(host.writes().length, 0)
})

test('absent Agent, malformed arguments and blocked actions cannot trigger a write', async t => {
  const host = agentHost(t)
  const call = host.execution('bgh_issue_create', { repo, title: 'Example' })
  delete call.agent
  assert.equal((await host.ask(call)).kind, 'deny')
  assert.equal((await host.run(call)).code, 'approval-required')
  for (const [name, args] of [
    ['bgh_issue_create', null],
    ['bgh_issue_create', { repo, title: 'bad', method: 'DELETE' }],
    ['bgh_issue_create', { repo: '../x', title: 'bad' }],
    ['bgh_pr_merge', { repo, number: -1 }],
    ['bgh_pr_merge', { repo, number: Number.MAX_SAFE_INTEGER + 1 }],
    ['bgh_pr_merge', { repo, number: 1, method: '--merge' }],
    ['bgh_pr_review', { repo, number: 1, action: 'approve', comments: [{ path: 'x', line: 1, body: 'x', bad: true }] }],
    ['bgh_workflow', { repo, action: ['dispatch'] }],
    ['bgh_workflow', { repo, action: 'dispatch', workflow: {}, ref: 'main' }],
  ]) {
    const exec = host.execution(name, args)
    assert.equal((await host.ask(exec)).kind, 'deny', name)
    assert.equal((await host.run(exec)).code, 'bad-args', name)
  }
  assert.equal(host.calls.length, 0)
})

test('workflow reads never prompt. Rerun and dispatch specify the exact run, workflow and ref', async t => {
  const host = agentHost(t)
  for (const action of ['list-workflows', 'list-runs', 'view-run', 'logs']) {
    assert.equal(isMutatingCall('bgh_workflow', { action }), false)
    assert.equal((await host.ask(host.execution('bgh_workflow', { action }))).kind, 'allow')
  }
  const rerun = host.execution('bgh_workflow', { repo, action: 'rerun', runId: 2026, failedOnly: true })
  assert.match((await host.ask(rerun)).reason, /rerun.*2026.*failedOnly.*true/u)
  assert.equal((await host.run(rerun)).status, 'ok')
  const dispatch = host.execution('bgh_workflow', { repo, action: 'dispatch', workflow: 'ci.yml', ref: 'release/next' })
  assert.match((await host.ask(dispatch)).reason, /dispatch.*ci\.yml.*release\/next/u)
  assert.equal((await host.run(dispatch)).status, 'ok')
  assert.deepEqual(host.writes().map(call => call.args[1]), [
    'repos/' + repo + '/actions/runs/2026/rerun-failed-jobs', 'repos/' + repo + '/actions/workflows/ci.yml/dispatches',
  ])
  assert.deepEqual(JSON.parse(host.writes()[1].input), { ref: 'release/next' })
})

test('issue updates and PR comments cannot use the wrong GitHub object type', async t => {
  const host = agentHost(t, ({ path }) => response(path.includes('/issues/')
    ? { number: 131, pull_request: { url: 'fixture' } }
    : { number: 131 }))
  const issue = host.execution('bgh_issue_update', { repo, number: 131, state: 'closed' })
  const comment = host.execution('bgh_pr_comment', { repo, number: 128, body: 'Example' })
  assert.equal((await host.ask(issue)).kind, 'deny')
  assert.equal((await host.ask(comment)).kind, 'deny')
  assert.equal(host.writes().length, 0)
})

test('a merge pins the reviewed head and base, rejects source deletion and never updates a changed target', async t => {
  let current = pr
  const host = agentHost(t, ({ method }) => response(method === 'GET' ? current : { merged: true, sha }))
  const merge = { repo, number: 131, method: 'rebase', expectedHeadSha: sha }
  const noDelete = host.execution('bgh_pr_merge', { ...merge, deleteBranch: true })
  assert.equal((await host.ask(noDelete)).kind, 'deny')
  assert.equal((await host.ask(host.execution('bgh_pr_merge', { ...merge, expectedHeadSha: 'b'.repeat(40) }))).kind, 'deny')
  for (const change of [{ head: { sha: 'b'.repeat(40) } }, { base: { ref: 'production' } }]) {
    const exec = host.execution('bgh_pr_merge', merge)
    const decision = await host.ask(exec)
    assert.equal(decision.kind, 'ask')
    assert.ok(decision.reason.includes(sha))
    assert.match(decision.reason, /#131.*feature → main.*rebase/u)
    current = { ...pr, ...change }
    assert.equal((await host.run(exec)).code, 'conflict')
    current = pr
  }
  assert.equal(host.writes().length, 0)
  const merged = await host.approved('bgh_pr_merge', merge)
  assert.equal(merged.merged, true)
  assert.equal(merged.branchDeleted, false)
  assert.equal(host.writes().length, 1)
  assert.deepEqual(JSON.parse(host.writes()[0].input), { merge_method: 'rebase', sha })
})

test('global GraphQL thread ids must resolve to the approved repository and pull request', async t => {
  const host = agentHost(t, () => response({ data: { node: { pullRequest: { number: 131, repository: { nameWithOwner: 'other/project' } } } } }))
  const exec = host.execution('bgh_pr_review', { repo, number: 131, action: 'resolve-thread', threadId: 'T_99' })
  assert.equal((await host.ask(exec)).kind, 'deny')
  assert.equal(host.reads().length, 1)
  assert.match(JSON.parse(host.reads()[0].input).query, /^query/u)
})

test('previews identify file deletions and force leases and redact token-shaped text', () => {
  const files = approvalReason('bgh_push_files', {
    repo, branch: 'feature', files: [{ path: 'gone.txt', delete: true }, { path: 'new.txt', content: 'sensitive' }],
  })
  assert.match(files, /feature.*delete "gone.txt".*write "new.txt"/u)
  assert.equal(files.includes('sensitive'), false)
  assert.match(approvalReason('bgh_git_push', { repo, remote: 'alt', branch: 'feature', force: true, lease: sha }), /force-with-lease a{40}.*alt\/feature/u)
  assert.doesNotMatch(approvalReason('bgh_issue_create', { repo, title: 'ghp_' + 'X'.repeat(36) }), /ghp_/u)
})

test('invalid paths, contradictory changes and embedded credentials fail before a remote mutation', async t => {
  const host = agentHost(t)
  const secret = 'ghp_' + 'X'.repeat(36)
  for (const files of [
    [{ path: 'a', delete: true, content: 'contradiction' }],
    [{ path: '../private', content: 'x' }],
    [{ path: 'a', content: 'a' }, { path: 'a/b', content: 'b' }],
    [{ path: 'a', content: 'a' }, { path: 'a', content: 'b' }],
    [{ path: 'secret', content: secret }],
    [{ path: 'secret', encoding: 'base64', content: Buffer.from(secret).toString('base64') }],
  ]) {
    const exec = host.execution('bgh_push_files', { repo, branch: 'feature', message: 'test', files })
    assert.equal((await host.ask(exec)).kind, 'deny')
    assert.equal((await host.run(exec)).code, 'approval-required')
  }
  assert.equal(host.reads().length, 0)
})

test('aborting the runtime stops active gh readers and prevents later dispatch', async t => {
  const host = agentHost(t, () => new Promise(() => {}))
  const read = host.read('bgh_issue', { repo, number: 123 })
  await new Promise(resolve => setImmediate(resolve))
  host.lifetime.abort()
  assert.equal((await read).code, 'cancelled')
  assert.equal(host.reads()[0].killed, true)
  assert.equal((await host.read('bgh_account', {})).code, 'cancelled')
})
