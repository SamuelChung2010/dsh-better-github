import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { AuthStore } from '../../dist/auth.js'
import { resolveConfig } from '../../dist/config.js'
import { createRuntime } from '../../dist/tools/shared.js'
import { createTools, MIXED_TOOLS, WRITE_TOOLS } from '../../dist/tools/index.js'
import { actionAllowed, approvalReason, isMutatingCall, registerApprovalGate } from '../../dist/approval.js'
import { parseReviewComments } from '../../dist/tools/pulls.js'

const root = await mkdtemp(join(tmpdir(), 'dsh-gh-tools-'))
process.env.DSH_HOME = root
const config = resolveConfig({})
const runtime = createRuntime(config, new AuthStore(undefined, config))
const tools = createTools(runtime)

test.after(async () => { await rm(root, { recursive: true, force: true }) })

test('every expected tool is registered exactly once', () => {
  assert.equal(tools.length, 20)
  const names = tools.map((tool) => tool.name)
  assert.equal(new Set(names).size, names.length)
  for (const name of names) assert.match(name, /^gh_/)
  for (const required of ['gh_account', 'gh_repo', 'gh_file', 'gh_pr', 'gh_pr_create', 'gh_pr_merge', 'gh_push_files', 'gh_git_push', 'gh_api']) {
    assert.ok(names.includes(required), `missing ${required}`)
  }
})

test('every tool declares parameters, an output schema, and an executor', () => {
  for (const tool of tools) {
    assert.equal(typeof tool.description, 'string')
    assert.ok(tool.description.length > 20, `${tool.name} needs a real description`)
    assert.equal(tool.parameters.type, 'object')
    assert.ok(tool.parameters.properties !== undefined, `${tool.name} needs properties`)
    assert.ok(tool.output.schema !== undefined)
    assert.equal(typeof tool.output.render, 'function')
    assert.equal(typeof tool.execute, 'function')
  }
})

test('write tools are exactly the mutating surface', () => {
  const expected = ['gh_pr_create', 'gh_pr_update', 'gh_pr_review', 'gh_pr_comment', 'gh_pr_merge', 'gh_issue_create', 'gh_issue_update', 'gh_push_files', 'gh_git_push', 'gh_workflow', 'gh_api']
  assert.deepEqual([...WRITE_TOOLS].sort(), expected.sort())
  const names = new Set(tools.map((tool) => tool.name))
  for (const name of WRITE_TOOLS) assert.ok(names.has(name))
})

test('mixed tools are the ones that read and write', () => {
  assert.deepEqual([...MIXED_TOOLS].sort(), ['gh_api', 'gh_workflow'])
  for (const name of MIXED_TOOLS) assert.ok(WRITE_TOOLS.has(name))
  for (const name of WRITE_TOOLS) {
    if (!MIXED_TOOLS.has(name)) assert.equal(isMutatingCall(name, {}), true)
  }
  assert.equal(isMutatingCall('gh_workflow', { action: 'logs' }), false)
  assert.equal(isMutatingCall('gh_workflow', { action: 'rerun' }), true)
  assert.equal(isMutatingCall('gh_workflow', {}), false)
  assert.equal(isMutatingCall('gh_api', { method: 'GET' }), false)
  assert.equal(isMutatingCall('gh_api', { method: 'delete' }), true)
  assert.equal(isMutatingCall('gh_pr', {}), false)
})

test('gh_pr lists as well as reads, and reviews accept inline comments', () => {
  const pr = tools.find((tool) => tool.name === 'gh_pr')
  assert.deepEqual(pr.parameters.properties.action.enum, ['read', 'list'])
  const prRequired = pr.parameters.required ?? []
  assert.equal(prRequired.includes('number'), false)
  assert.deepEqual(pr.parameters.properties.state.enum, ['open', 'closed', 'merged', 'all'])
  const review = tools.find((tool) => tool.name === 'gh_pr_review')
  assert.equal(review.parameters.properties.comments.type, 'array')
  assert.deepEqual(review.parameters.properties.comments.items.required, ['path', 'line', 'body'])
})

test('inline review comments are validated before any API call', () => {
  assert.deepEqual(parseReviewComments(undefined), { ok: true, comments: [] })
  const good = parseReviewComments([
    { path: 'src/a.ts', line: 12, body: 'nit: rename this' },
    { path: 'src/b.ts', line: 4, side: 'LEFT', body: 'the old line' },
    { path: 'src/c.ts', line: 9, startLine: 7, body: 'multi-line' },
  ])
  assert.equal(good.ok, true)
  assert.equal(good.comments.length, 3)
  assert.equal(good.comments[0].side, 'RIGHT')
  assert.equal(good.comments[1].side, 'LEFT')
  assert.equal(good.comments[2].startLine, 7)
  assert.equal(parseReviewComments('nope').ok, false)
  assert.match(parseReviewComments([{ path: 'a', line: 0, body: 'x' }]).error.code, /^bad-args$/)
  assert.equal(parseReviewComments([{ path: '', line: 1, body: 'x' }]).ok, false)
  assert.equal(parseReviewComments([{ path: 'a', line: 1, body: '  ' }]).ok, false)
  assert.equal(parseReviewComments([{ path: 'a', line: 3, startLine: 9, body: 'x' }]).ok, false)
  assert.equal(parseReviewComments([null]).ok, false)
})

test('approval reasons name the target and the effect', () => {
  assert.match(approvalReason('gh_pr_create', { repo: 'cli/cli', title: 'Fix' }), /create pull request "Fix" in cli\/cli/)
  assert.match(approvalReason('gh_pr_merge', { repo: 'cli/cli', number: 7, method: 'squash' }), /merge pull request #7 in cli\/cli \(squash\)/)
  assert.match(approvalReason('gh_push_files', { repo: 'cli/cli', branch: 'feat', files: [1, 2] }), /commit 2 file change\(s\) to feat in cli\/cli/)
  assert.match(approvalReason('gh_git_push', { repo: 'cli/cli', branch: 'main', force: true }), /force-with-lease/)
  assert.match(approvalReason('gh_api', { method: 'post', path: 'repos/a/b' }), /POST repos\/a\/b/)
})

test('the allowlist honours the wildcard', () => {
  assert.equal(actionAllowed(config, 'pr.merge'), true)
  const restricted = resolveConfig({ allowedActions: ['pr.create'] })
  assert.equal(actionAllowed(restricted, 'pr.create'), true)
  assert.equal(actionAllowed(restricted, 'pr.merge'), false)
})

/** Install the gate on a fake context and return its listener. */
function captureGate(configuration) {
  let listener
  const ctx = { on: (event, fn) => { assert.equal(event, 'tools/pre-execute'); listener = fn; return () => {} } }
  registerApprovalGate(ctx, configuration)
  return listener
}

test('the gate asks for writes, delegates reads, and denies unlisted actions', async () => {
  const listener = captureGate(config)
  let delegated = 0
  const next = async () => { delegated += 1; return { kind: 'allow' } }

  assert.deepEqual(await listener({ name: 'gh_pr', arguments: {} }, next), { kind: 'allow' })
  assert.equal(delegated, 1)

  const asked = await listener({ name: 'gh_pr_merge', arguments: { repo: 'a/b', number: 1 } }, next)
  assert.equal(asked.kind, 'ask')
  assert.match(asked.reason, /dsh-gh: merge pull request #1/)

  const readApi = await listener({ name: 'gh_api', arguments: { method: 'GET', path: 'user' } }, next)
  assert.deepEqual(readApi, { kind: 'allow' })
  const writeApi = await listener({ name: 'gh_api', arguments: { method: 'DELETE', path: 'repos/a/b' } }, next)
  assert.equal(writeApi.kind, 'ask')

  const restricted = captureGate(resolveConfig({ allowedActions: ['pr.create'] }))
  const denied = await restricted({ name: 'gh_pr_merge', arguments: { repo: 'a/b', number: 1 } }, next)
  assert.equal(denied.kind, 'deny')
  assert.match(denied.reason, /not in allowedActions/)
})

test('reading CI never prompts; rerun and dispatch do', async () => {
  const listener = captureGate(config)
  let delegated = 0
  const next = async () => { delegated += 1; return { kind: 'allow' } }

  for (const action of ['list-workflows', 'list-runs', 'view-run', 'logs']) {
    assert.deepEqual(await listener({ name: 'gh_workflow', arguments: { action } }, next), { kind: 'allow' })
  }
  assert.equal(delegated, 4)
  assert.deepEqual(await listener({ name: 'gh_workflow', arguments: {} }, next), { kind: 'allow' })

  for (const action of ['rerun', 'dispatch']) {
    const decision = await listener({ name: 'gh_workflow', arguments: { action, repo: 'a/b' } }, next)
    assert.equal(decision.kind, 'ask')
    assert.match(decision.reason, /run GitHub Actions action/)
  }

  const restricted = captureGate(resolveConfig({ allowedActions: ['pr.create'] }))
  assert.equal((await restricted({ name: 'gh_workflow', arguments: { action: 'rerun' } }, next)).kind, 'deny')
  assert.deepEqual(await restricted({ name: 'gh_workflow', arguments: { action: 'logs' } }, next), { kind: 'allow' })
})
