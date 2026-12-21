import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AuthStore } from '../../dist/auth.js'
import { resolveConfig } from '../../dist/config.js'
import { PANEL_ROUTE, panelRoute } from '../../dist/routes.js'
import { isolateGhEnv, mockGh, signedIn } from '../helpers/mock-gh.mjs'

test.beforeEach(isolateGhEnv)

const repo = 'sample/widgets'
const updatedAt = '2026-12-01T10:00:00Z'
const sha = 'a'.repeat(40)
const issue = { kind: 'issue', number: 42, repo }
const pr = { kind: 'pr', number: 43, repo }
const draft = { type: 'newIssue', repo, title: 'A title', body: '问题描述\n\n- [ ] reproduce' }
const pull = { type: 'newPull', repo, title: 'Improve search', body: '', base: 'main', head: 'fork:feature', draft: true }
const merge = { type: 'merge', ...pr, sha, base: 'main', method: 'squash' }
const review = { type: 'review', ...pr, sha, base: 'main', body: 'Please add tests.', event: 'REQUEST_CHANGES' }
const issueData = {
  number: issue.number, repository_url: 'https://api.github.com/repos/' + repo,
  title: 'Current title', body: '', created_at: updatedAt, updated_at: updatedAt, state: 'open',
}
const pullData = {
  ...issueData, number: pr.number, base: { ref: 'main', repo: { full_name: repo } },
  head: { sha, ref: 'patch' }, additions: 1, deletions: 0, changed_files: 1, mergeable: true,
}
const headers = { 'x-dsh-better-github': '1', 'content-type': 'application/json; charset=utf-8' }
const response = value => ({ stdout: JSON.stringify(value) })
const failure = code => ({ ok: false, code })

function request(body, options = {}) {
  return new Request('https://harness.example' + PANEL_ROUTE, {
    method: 'POST', headers, body, duplex: 'half', ...options,
  })
}

/** Exercise the actual route, account cache, API translation and CLI serialization. Only spawn is stubbed. */
function mount(t, {
  config = {}, auth = () => signedIn('lin'), read = path => response(path === 'repos/' + repo ? { full_name: repo }
    : path.endsWith('/43') ? pullData : issueData),
  write = () => response({ number: 100 }), workspacePath = () => undefined,
} = {}) {
  const calls = mockGh(t, (args, input) => {
    if (args[0] === 'auth') return auth()
    if (args[0] !== 'api') throw new Error('Unexpected gh operation')
    const method = args[args.indexOf('--method') + 1]
    return method === 'GET' ? read(args[1]) : write(args[1], method, JSON.parse(input))
  })
  const settings = resolveConfig(config)
  const store = new AuthStore(undefined, settings)
  const route = panelRoute({ config: settings, store, workspacePath })
  t.after(() => { route.dispose(); store.dispose() })
  const submit = async (data, login = 'lin') => (await route.fetch(request(JSON.stringify({ data, login })))).json()
  const preview = mutation => submit({ op: 'preview', mutation })
  const prepare = async mutation => {
    const result = await preview(mutation)
    assert.equal(result.ok, true, JSON.stringify(result))
    return result.value
  }
  const confirm = ticket => submit({ op: 'confirm', ticket })
  const writes = () => calls.filter(({ args }) => args[0] === 'api' && !args.includes('GET'))
  return { route, calls, submit, preview, prepare, confirm, writes }
}

test('owner route checks method, same-site headers, UTF-8 JSON and request byte budget before CLI calls', async t => {
  const { route, calls } = mount(t)
  const status = JSON.stringify({ data: { op: 'status' } })
  const cases = [
    [request(undefined, { method: 'GET' }), 403, 'forbidden'],
    [request(status, { headers: { 'content-type': 'application/json' } }), 403, 'forbidden'],
    [request(status, { headers: { ...headers, 'content-type': 'text/plain' } }), 403, 'forbidden'],
    [request(status, { headers: { ...headers, 'sec-fetch-site': 'cross-site' } }), 403, 'forbidden'],
    [request(undefined), 400, 'validation'], [request('['), 400, 'validation'],
    [request(Uint8Array.of(0xff)), 400, 'validation'],
    [request(status, { headers: { ...headers, 'content-length': '327681' } }), 413, 'too-large'],
    [request('字'.repeat(110_000)), 413, 'too-large'],
  ]
  for (const [input, expected, code] of cases) {
    const result = await route.fetch(input)
    assert.equal(result.status, expected)
    assert.equal(result.headers.get('cache-control'), 'no-store')
    assert.equal(result.headers.get('x-content-type-options'), 'nosniff')
    assert.deepEqual(await result.json(), failure(code))
  }
  assert.equal(calls.length, 0)
})

test('rejects extra fields, untyped refresh and malformed confirmation tickets', async t => {
  const { route, submit, calls } = mount(t)
  const malformed = [
    null, [], {}, { op: 'status', refresh: 'true' }, { op: 'status', workspaceId: 123 },
    { op: 'status', workspaceId: '' }, { op: 'status', cwd: 'untrusted' },
    { op: 'dismiss', ticket: 123 }, { op: 'confirm', ticket: {} }, { op: 'confirm', ticket: '' },
    { op: 'confirm', ticket: 'x'.repeat(65) }, { op: 'confirm', ticket: 'id', mutation: draft },
    { op: 'preview', mutation: draft, host: 'other' },
  ]
  for (const data of malformed) assert.deepEqual(await submit(data), failure('validation'))
  const extra = await route.fetch(request(JSON.stringify({ data: { op: 'status' }, path: 'user' })))
  assert.deepEqual(await extra.json(), failure('validation'))
  assert.equal(calls.length, 0)
})

test('status requires no prior login and passes only a registered workspace identifier', async t => {
  const ids = []
  const { route, submit } = mount(t, {
    workspacePath: id => { ids.push(id) },
    config: { readOnly: true, allowedActions: [] },
  })
  const status = await route.fetch(request(JSON.stringify({ data: { op: 'status', workspaceId: 'workspace-123' } })))
  assert.deepEqual(ids, ['workspace-123'])
  assert.deepEqual(await status.json(), { ok: true, value: {
    login: 'lin', accounts: ['lin'], source: 'gh', scopes: ['repo', 'read:org'], host: 'github.com',
    readOnly: true, allowedActions: [], workspace: { repo: null, remote: null, branch: null },
  } })
  const unauthenticated = await route.fetch(request(JSON.stringify({ data: { op: 'detail', ...issue } })))
  assert.deepEqual(await unauthenticated.json(), failure('not-connected'))
  assert.deepEqual(await submit({ op: 'detail', ...issue }, 'someone'), failure('account-changed'))
  assert.equal((await submit({ op: 'detail', ...issue })).value.title, 'Current title')
})

test('a rejected GitHub credential invalidates the cached identity without returning diagnostics', async t => {
  let loggedIn = true
  const { submit, calls } = mount(t, {
    auth: () => loggedIn ? signedIn('lin') : response({ hosts: {} }),
    read: () => { loggedIn = false; return { code: 1, stderr: 'PRIVATE (HTTP 401)' } },
  })
  assert.equal((await submit({ op: 'status' })).value.login, 'lin')
  assert.deepEqual(await submit({ op: 'detail', ...issue }), failure('not-connected'))
  assert.equal((await submit({ op: 'status' })).value.login, null)
  assert.equal(calls.filter(call => call.args[0] === 'auth').length, 3)
  assert.equal(calls.filter(call => call.args[0] === 'api').length, 1)
})

test('read-only and action-specific policy apply before previews and allow independent read operations', async t => {
  const { preview, submit, writes, calls } = mount(t, { config: { readOnly: true } })
  assert.deepEqual(await preview(draft), failure('read-only'))
  assert.deepEqual(await preview(merge), failure('read-only'))
  assert.equal(calls.some(({ args }) => args[0] === 'api'), false)
  assert.equal((await submit({ op: 'detail', ...pr })).ok, true)
  assert.equal(writes().length, 0)
})

test('policy distinguishes Issue comments, PR comments, reviews and merge', async t => {
  const { preview, writes } = mount(t, { config: { allowedActions: ['pr.comment', 'pr.review'] } })
  assert.deepEqual(await preview({ type: 'comment', ...issue, body: 'Hello' }), failure('read-only'))
  assert.equal((await preview({ type: 'comment', ...pr, body: 'Hello' })).ok, true)
  assert.equal((await preview(review)).ok, true)
  assert.deepEqual(await preview(merge), failure('read-only'))
  assert.equal(writes().length, 0)
})

test('malformed mutations, duplicate metadata, credentials and control characters fail before a repository lookup', async t => {
  const { preview, calls } = mount(t)
  const token = 'ghp_' + 'x'.repeat(32)
  for (const mutation of [
    null, {}, { ...draft, type: 'unknown' }, { ...draft, title: '\r\n' }, { ...draft, title: 'hidden\u202etext' },
    { ...draft, repo: '../repo' }, { ...draft, host: 'elsewhere' }, { ...draft, body: 'x'.repeat(65_537) },
    { ...draft, repo: 'org/' + token }, { ...draft, body: token }, { ...draft, assignees: [token] },
    { ...draft, assignees: ['Lin', 'lin'] }, { ...draft, labels: ['bug', 'BUG'] },
    { ...pull, head: token }, { ...pull, base: token }, { ...pull, head: 'main' }, { ...pull, base: '--flag' },
    { ...pull, head: 'user:feat:bad' }, { ...pull, draft: 'yes' },
    { ...issue, type: 'edit', updatedAt }, { ...pr, type: 'edit', updatedAt, labels: ['bug'] },
    { ...issue, type: 'comment', body: ' ' }, { ...issue, type: 'state', state: 'merged', updatedAt },
    { ...review, body: '' }, { ...review, kind: 'issue' }, { ...review, event: 'SKIP' },
    { ...merge, method: 'force' }, { ...merge, sha: 'abc' }, { ...merge, number: -1 },
  ]) assert.deepEqual(await preview(mutation), failure('validation'))
  assert.equal(calls.some(({ args }) => args[0] === 'api'), false)
})

test('a preview is immutable, single-use under concurrent confirmation and sends Markdown via stdin', async t => {
  const { prepare, confirm, writes } = mount(t)
  const preview = await prepare(draft)
  assert.deepEqual(preview.mutation, draft)
  assert.equal(preview.host, 'github.com')
  assert.equal(preview.login, 'lin')
  assert.equal(writes().length, 0)
  preview.mutation.body = 'Local edits after approval'
  const results = await Promise.all([confirm(preview.ticket), confirm(preview.ticket)])
  assert.deepEqual(results.find(result => result.ok), { ok: true, value: { number: 100, ignored: [] } })
  assert.deepEqual(results.find(result => !result.ok), failure('expired'))
  assert.deepEqual(await confirm(preview.ticket), failure('expired'))
  assert.equal(writes().length, 1)
  const [{ input, args }] = writes()
  assert.deepEqual(args, ['api', 'repos/sample/widgets/issues', '--hostname', 'github.com', '--method', 'POST', '--input', '-'])
  assert.deepEqual(JSON.parse(input), { title: draft.title, body: draft.body })
})

test('discarded, expired and evicted tickets cannot submit a write', async t => {
  let now = 1000
  t.mock.method(Date, 'now', () => now)
  const { prepare, submit, confirm, writes } = mount(t)
  const { ticket } = await prepare(draft)
  assert.deepEqual(await submit({ op: 'dismiss', ticket }), { ok: true, value: null })
  assert.deepEqual(await confirm(ticket), failure('expired'))
  const stale = await prepare(draft)
  now = stale.expires
  assert.deepEqual(await confirm(stale.ticket), failure('expired'))
  const oldest = await prepare(draft)
  for (let i = 0; i < 16; i++) await prepare(draft)
  assert.deepEqual(await confirm(oldest.ticket), failure('expired'))
  assert.equal(writes().length, 0)
})

test('a change in active gh identity during confirmation blocks the write', async t => {
  let login = 'lin'
  const { prepare, confirm, writes } = mount(t, { auth: () => signedIn(login) })
  const { ticket } = await prepare(draft)
  login = 'another'
  assert.deepEqual(await confirm(ticket), failure('account-changed'))
  assert.equal(writes().length, 0)
})

test('checks expiration again after the final account check', async t => {
  let now = 1000, next = 1000
  t.mock.method(Date, 'now', () => now)
  const { prepare, confirm, writes } = mount(t, { auth: () => { now = next; return signedIn('lin') } })
  const preview = await prepare(draft)
  next = preview.expires
  assert.deepEqual(await confirm(preview.ticket), failure('expired'))
  assert.equal(writes().length, 0)
})

test('creating an issue or PR rejects a redirected repository before publishing', async t => {
  const { prepare, confirm, writes } = mount(t, { read: () => response({ full_name: 'elsewhere/archive' }) })
  for (const mutation of [draft, pull]) {
    assert.deepEqual(await confirm((await prepare(mutation)).ticket), failure('conflict'))
  }
  assert.equal(writes().length, 0)
})

test('a blocked or retargeted pull cannot use an earlier preview to merge', async t => {
  let data = pullData
  const { prepare, preview, confirm, writes } = mount(t, { read: () => response(data) })
  const before = await prepare(merge)
  assert.equal(before.head, 'patch')
  data = { ...pullData, mergeable_state: 'blocked' }
  assert.deepEqual(await confirm(before.ticket), failure('blocked'))
  assert.deepEqual(await preview(merge), failure('blocked'))
  data = { ...pullData, base: { ref: 'main', repo: { full_name: 'elsewhere/archive' } } }
  assert.deepEqual(await preview(merge), failure('conflict'))
  assert.equal(writes().length, 0)
})

test('rechecks Issue timestamp, PR head, kind and merge readiness against the latest detail', async t => {
  let data = issueData
  const { prepare, preview, confirm, writes } = mount(t, { read: () => response(data) })
  const edit = { ...issue, type: 'edit', body: 'Changed', updatedAt }
  const original = await prepare(edit)
  assert.equal(original.title, issueData.title)
  data = { ...issueData, updated_at: '2026-12-02T10:00:00Z' }
  assert.deepEqual(await confirm(original.ticket), failure('conflict'))
  data = { ...issueData, pull_request: {} }
  assert.deepEqual(await preview(edit), failure('not-found'))
  data = { ...issueData, body: 'ghp_' + 'x'.repeat(32) }
  assert.deepEqual(await preview(edit), failure('conflict'))
  data = { ...issueData, title: '[REDACTED]' }
  assert.deepEqual(await preview({ ...edit, title: 'Updated' }), failure('conflict'))
  for (const changed of [{ base: { ...pullData.base, ref: 'release' } }, { draft: true }, { mergeable: false }, { merged: true, state: 'closed' }, { head: { ...pullData.head, sha: 'b'.repeat(40) } }]) {
    data = pullData
    const { ticket } = await prepare(merge)
    data = { ...pullData, ...changed }
    assert.deepEqual(await confirm(ticket), failure('conflict'))
  }
  assert.equal(writes().length, 0)
})

test('a successful issue write reports labels and assignees silently ignored by GitHub', async t => {
  const { prepare, confirm } = mount(t, { write: () => response({ number: 100, assignees: [], labels: [] }) })
  const { ticket } = await prepare({ ...draft, labels: ['bug'], assignees: ['lin'] })
  assert.deepEqual(await confirm(ticket), { ok: true, value: { number: 100, ignored: ['labels', 'assignees'] } })
})

test('each supported write uses the exact method, path and fields shown in its preview', async t => {
  let result
  const { prepare, confirm, writes } = mount(t, { write: () => response(result) })
  const scenarios = [
    [pull, 'POST', 'pulls', { title: pull.title, head: pull.head, base: 'main', draft: true, body: '' }, { number: 100 }],
    [{ ...issue, type: 'edit', updatedAt, body: '', labels: ['Bug'], assignees: [] }, 'PATCH', 'issues/42',
      { body: '', labels: ['Bug'], assignees: [] }, { number: 42, labels: [{ name: 'bug' }], assignees: [] }],
    [{ ...pr, type: 'edit', updatedAt, title: 'New' }, 'PATCH', 'pulls/43', { title: 'New' }, { number: 43 }],
    [{ ...issue, type: 'state', updatedAt, state: 'closed' }, 'PATCH', 'issues/42', { state: 'closed' }, { number: 42 }],
    [{ ...pr, type: 'state', updatedAt, state: 'closed' }, 'PATCH', 'pulls/43', { state: 'closed' }, { number: 43 }],
    [{ ...issue, type: 'comment', body: 'Comment' }, 'POST', 'issues/42/comments', { body: 'Comment' }, { id: 1 }],
    [{ ...pr, type: 'comment', body: 'Thanks!' }, 'POST', 'issues/43/comments', { body: 'Thanks!' }, { id: 2 }],
    [review, 'POST', 'pulls/43/reviews', { body: review.body, event: review.event, commit_id: sha }, { id: 3 }],
    [{ ...review, event: 'APPROVE', body: '' }, 'POST', 'pulls/43/reviews', { event: 'APPROVE', commit_id: sha }, { id: 4 }],
    [{ ...review, event: 'COMMENT' }, 'POST', 'pulls/43/reviews', { event: 'COMMENT', body: review.body, commit_id: sha }, { id: 5 }],
    [merge, 'PUT', 'pulls/43/merge', { merge_method: merge.method, sha }, { merged: true }],
  ]
  for (const [mutation, method, path, body, payload] of scenarios) {
    result = payload
    const preview = await prepare(mutation)
    assert.deepEqual(preview.mutation, mutation)
    assert.deepEqual(await confirm(preview.ticket), { ok: true, value: { number: mutation.number ?? 100, ignored: [] } })
    const { args, input } = writes().at(-1)
    assert.deepEqual(args, ['api', 'repos/' + repo + '/' + path, '--hostname', 'github.com', '--method', method, '--input', '-'])
    assert.deepEqual(JSON.parse(input), body)
  }
  assert.equal(writes().length, scenarios.length)
})

test('reopens a closed issue or unmerged PR but refuses a merged PR', async t => {
  let data
  const { prepare, preview, confirm, writes } = mount(t, {
    read: () => response(data), write: () => response({ number: data.number, state: 'open' }),
  })
  for (const target of [issue, pr]) {
    data = { ...(target === pr ? pullData : issueData), state: 'closed' }
    const { ticket } = await prepare({ type: 'state', ...target, state: 'open', updatedAt })
    assert.deepEqual(await confirm(ticket), { ok: true, value: { number: target.number, ignored: [] } })
    assert.deepEqual(JSON.parse(writes().at(-1).input), { state: 'open' })
  }
  data.merged = true
  assert.deepEqual(await preview({ type: 'state', ...pr, state: 'open', updatedAt }), failure('conflict'))
  assert.equal(writes().length, 2)
})

test('rejected or uncertain writes are never retried and do not leak server diagnostics', async t => {
  let result
  const { prepare, confirm, writes } = mount(t, { write: () => result })
  const scenarios = [
    [draft, { code: 1, stderr: 'PRIVATE (HTTP 403)' }, 'forbidden'],
    [draft, { code: 1, stderr: 'PRIVATE (HTTP 422)' }, 'validation'],
    [draft, { code: 1, stderr: 'PRIVATE (HTTP 429)' }, 'rate-limit'],
    [merge, { code: 1, stderr: 'PRIVATE (HTTP 409)' }, 'conflict'],
    [merge, response({ merged: false }), 'conflict'],
    [review, response({}), 'unknown-result'],
    [review, response({ id: -1 }), 'unknown-result'],
    [draft, response({ number: -2 }), 'unknown-result'],
    [draft, { code: 1, stderr: 'PRIVATE (HTTP 502)' }, 'unknown-result'],
    [draft, { stdout: '{' }, 'unknown-result'],
    [{ ...issue, type: 'state', state: 'closed', updatedAt }, response({ number: 99 }), 'unknown-result'],
  ]
  for (const [mutation, payload, code] of scenarios) {
    result = payload
    const { ticket } = await prepare(mutation)
    assert.deepEqual(await confirm(ticket), failure(code))
    assert.deepEqual(await confirm(ticket), failure('expired'))
  }
  assert.equal(writes().length, scenarios.length)
})

test('disposal cancels a stalled streaming request and refuses new requests', async t => {
  let cancelled = false
  const { route, calls } = mount(t)
  const body = new ReadableStream({ cancel() { cancelled = true } })
  const pending = route.fetch(request(body))
  route.dispose()
  assert.equal(cancelled, true)
  assert.deepEqual(await (await pending).json(), failure('cancelled'))
  const closed = await route.fetch(request('{}'))
  assert.equal(closed.status, 503)
  assert.deepEqual(await closed.json(), failure('cancelled'))
  assert.equal(calls.length, 0)
})

for (const phase of ['read', 'write']) {
  test('disposal stops an active ' + phase + ' and preserves uncertainty after submission', async t => {
    const started = Promise.withResolvers(), stopped = Promise.withResolvers()
    const { route, calls, submit, prepare, confirm } = mount(t, {
      [phase]: () => { started.resolve(); return stopped.promise },
    })
    const pending = phase === 'read' ? submit({ op: 'detail', ...issue }) : confirm((await prepare(draft)).ticket)
    await started.promise
    route.dispose()
    stopped.resolve(response({ number: 100 }))
    assert.deepEqual(await pending, failure(phase === 'read' ? 'cancelled' : 'unknown-result'))
    assert.equal(calls.at(-1).killed, true)
  })
}

test('bounded concurrency reports busy and releases slots after the requests finish', async t => {
  const wait = Promise.withResolvers()
  const { route, submit, calls } = mount(t, { auth: () => wait.promise })
  const pending = Array.from({ length: 12 }, () => submit({ op: 'status' }))
  const busy = await route.fetch(request('{}'))
  assert.equal(busy.status, 429)
  assert.deepEqual(await busy.json(), failure('busy'))
  wait.resolve(signedIn('lin'))
  assert.ok((await Promise.all(pending)).every(result => result.ok))
  assert.equal(calls.length, 1, 'all overlapping clients share the live probe')
  assert.equal((await submit({ op: 'status' })).ok, true)
  assert.equal(calls.length, 2, 'a new panel rechecks the active account')
})

test('cached identity cannot expose a different active account’s data or authorize its previews', async t => {
  let login = 'lin'
  const { submit, preview, calls } = mount(t, { auth: () => signedIn(login) })
  assert.equal((await submit({ op: 'status' })).value.login, 'lin')
  login = 'mira'
  for (const request of [{ op: 'repos', query: '', page: 1 }, { op: 'detail', ...issue },
    { op: 'notes', ...issue, section: 'comments', page: 1 }]) {
    assert.deepEqual(await submit(request), failure('account-changed'))
  }
  assert.deepEqual(await preview(draft), failure('account-changed'))
  assert.equal(calls.some(({ args }) => args[0] === 'api'), false)
  assert.equal((await submit({ op: 'status' })).value.login, 'mira')
})

test('rejects missing and redirected repository identities on confirmation, even for an unchanged number', async t => {
  let data
  const { prepare, preview, confirm, writes } = mount(t, { read: () => response(data) })
  for (const [mutation, original, mismatch] of [
    [{ ...issue, type: 'comment', body: 'x' }, issueData, { repository_url: undefined }],
    [{ ...issue, type: 'state', state: 'closed', updatedAt }, issueData, { repository_url: 'https://other.test/repos/' + repo }],
    [merge, pullData, { base: { ref: 'main' } }],
    [merge, pullData, { repository_url: 'https://api.github.com/repos/other/code' }],
    [review, pullData, { pull_request: {} }],
  ]) {
    data = original
    const { ticket } = await prepare(mutation)
    data = { ...original, ...mismatch }
    assert.deepEqual(await confirm(ticket), failure('conflict'))
    assert.deepEqual(await preview(mutation), failure('conflict'))
  }
  assert.equal(writes().length, 0)
})

test('changed merge risk, PR source name and review target require another preview', async t => {
  let data
  const { prepare, preview, confirm, writes } = mount(t, { read: () => response(data) })
  for (const [mutation, change] of [
    [merge, { mergeable_state: 'unstable' }], [merge, { mergeable_state: 'unknown' }],
    [merge, { head: { sha, ref: 'new' } }], [review, { head: { sha, ref: 'new' } }],
    [review, { base: { ...pullData.base, ref: 'other' } }],
  ]) {
    data = { ...pullData, mergeable_state: 'clean' }
    const { ticket } = await prepare(mutation)
    data = { ...data, ...change }
    assert.deepEqual(await confirm(ticket), failure('conflict'))
  }
  data = { ...pullData, user: { login: 'LIN' } }
  assert.deepEqual(await preview({ ...review, event: 'APPROVE' }), failure('self-review'))
  assert.deepEqual(await preview(review), failure('self-review'))
  assert.equal((await preview({ ...review, event: 'COMMENT' })).ok, true)
  assert.equal(writes().length, 0)
})

test('redacted label sets cannot overwrite original labels, but edits to unrelated fields are safe', async t => {
  const edit = { ...issue, type: 'edit', updatedAt }
  const { preview, writes } = mount(t, {
    read: () => response({ ...issueData, labels: [{ name: '[REDACTED]' }] }),
  })
  assert.deepEqual(await preview({ ...edit, labels: [] }), failure('conflict'))
  assert.deepEqual(await preview({ ...edit, labels: ['[REDACTED]'] }), failure('validation'))
  assert.equal((await preview({ ...edit, body: 'Edit elsewhere.' })).ok, true)
  assert.equal(writes().length, 0)
})
