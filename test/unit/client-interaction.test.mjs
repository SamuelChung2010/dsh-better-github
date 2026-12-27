import assert from 'node:assert/strict'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'
import { act } from 'react'
import { loadClient } from '../helpers/client-host.mjs'

const repo = 'octo-lab/harbor'
const status = {
  login: 'lin', host: 'github.com', accounts: ['lin'], source: 'gh', readOnly: false, allowedActions: ['*'],
  workspace: { repo, branch: 'fix/focus', remote: 'origin' },
}
const issue = {
  number: 128, title: 'Keep focus', author: 'mira', state: 'open', body: 'Check the editor.',
  updatedAt: '2026-11-01T00:00:00Z', createdAt: '2026-10-15T00:00:00Z', comments: 1,
  labels: ['accessibility'], assignees: ['lin'], draft: false,
}
const defaults = {
  status,
  list: { items: [issue], more: false },
  detail: issue,
  notes: { items: [{ id: 4, author: 'ren', body: 'Test the keyboard.' }], more: false },
}

async function mount(t, responses = {}, configure, composer, clock = Date) {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://127.0.0.1/' })
  const { window } = dom, { document } = window
  const env = { window, document, localStorage: window.localStorage, Element: window.Element, HTMLElement: window.HTMLElement,
    navigator: window.navigator, IS_REACT_ACT_ENVIRONMENT: true, requestAnimationFrame: fn => fn() }
  const saved = new Map()
  for (const [name, value] of Object.entries(env)) {
    saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
  }
  const calls = [], signals = [], failures = []
  const host = loadClient({ ...env, Date: clock, fetch: async (path, options) => {
    const { login, data } = JSON.parse(options.body)
    if (data.op === 'repoStats' && !responses.repoStats) return { json: async () => ({ ok: true, value: [] }) }
    if (data.op === 'source' && !responses.source) {
      return { json: async () => ({ ok: true, value: { branch: 'main', description: '', head: null } }) }
    }
    calls.push(data)
    signals.push(options.signal)
    try {
      assert.equal(path, '/api/dsh-better-github')
      assert.equal(options.credentials, 'same-origin')
      assert.equal(options.redirect, 'error')
      assert.equal(options.headers['x-dsh-better-github'], '1')
      if (data.op !== 'status') assert.equal(login, 'lin')
      const run = responses[data.op] ?? defaults[data.op]
      assert.notEqual(run, undefined, 'unexpected request ' + data.op)
      const out = typeof run === 'function' ? await run(data, options.signal) : run
      if (out instanceof Response) return out
      return { json: async () => out?.ok === false ? out : { ok: true, value: out } }
    } catch (error) { failures.push(error); throw error }
  } }, true)
  host.activate()
  configure?.(host)
  const { createRoot } = await import('react-dom/client')
  const root = createRoot(document.getElementById('root'))
  let mounted = true
  const unmount = async () => {
    if (mounted) await act(async () => root.unmount())
    mounted = false
  }
  t.after(async () => {
    await unmount()
    host.dispose()
    window.close()
    for (const [name, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else delete globalThis[name]
    }
    if (failures[0]) throw failures[0]
  })
  // Issue-focused scenarios enter Issues explicitly from the new landing page.
  const enterIssues = async () => {
    if (responses.source || composer) return
    const tabs = document.querySelector('.bgh-tabs')
    if (tabs?.querySelector('[aria-pressed=true]')?.textContent !== '代码') return
    const issues = [...tabs.querySelectorAll('button')].find(b => b.textContent === 'Issue')
    if (issues) await act(async () => issues.click())
  }
  const render = async () => { await act(async () => root.render(host.render(composer))); await enterIssues() }
  await render()
  const get = selector => document.querySelector(selector)
  const control = name => [...document.querySelectorAll('button')].find(el =>
    !el.closest('[hidden]') && (el.getAttribute('aria-label') === name || el.textContent === name))
  const click = async name => {
    const el = typeof name === 'string' ? control(name) : name
    assert.ok(el, 'Missing button ' + name)
    await act(async () => el.click())
    await enterIssues()
  }
  const input = (el, value) => act(async () => {
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set
    setter.call(el, value)
    el.dispatchEvent(new window.Event('input', { bubbles: true }))
  })
  const leave = () => act(async () => root.render(null))
  return { enterIssues, calls, signals, get, host, click, input, leave, unmount, render, control, document, window }
}

test('a warm return paints the previous list and discussion before status resolves without another content request', async t => {
  let identity = status
  const { calls, get, leave, render, click } = await mount(t, { status: () => identity })
  await click(get('.bgh-row'))
  await leave()
  const gate = Promise.withResolvers()
  identity = gate.promise
  await render()
  assert.match(get('.bgh-note').textContent, /Test the keyboard/u)
  assert.equal(get('.bgh-loading'), null)
  await act(async () => gate.resolve(status))
  await click('Issue')
  assert.ok(get('.bgh-row'))
  await leave()
  await render()
  assert.deepEqual(calls.map(x => x.op), ['status', 'list', 'detail', 'notes', 'status', 'status'])
  await click('刷新')
  assert.deepEqual(calls.slice(-2).map(x => x.op), ['status', 'list'])
})

test('late status changes and sign-out invalidate cached content even after returning to the previous login', async t => {
  let identity = status
  const { calls, get, render, leave } = await mount(t, { status: () => identity })
  await leave()
  identity = { ...status, changes: 1 }
  await render()
  assert.equal(calls.filter(c => c.op === 'list').length, 2)
  await leave()
  identity = { ...status, login: null }
  await render()
  assert.equal(get('.bgh-row'), null)
  await leave()
  identity = status
  await render()
  assert.equal(calls.filter(c => c.op === 'list').length, 3)
})

test('a different workspace never paints the previous list during a pending identity lookup', async t => {
  let identity = status
  const { host, calls, get, leave, render, enterIssues } = await mount(t, { status: () => identity })
  await leave()
  host.sessions({ a: { id: 'a', retainedBy: { mainView: 1 } } })
  const gate = Promise.withResolvers()
  identity = gate.promise
  await render()
  assert.equal(get('.bgh-row'), null)
  assert.equal(calls.at(-1).workspaceId, 'w1')
  await act(async () => gate.resolve(status))
  await enterIssues()
  assert.equal(calls.filter(c => c.op === 'list').length, 2)
})

test('panel reads expire, stay scoped by query and never survive a failed identity check', async t => {
  let clock = 0
  class Clock extends Date { static now() { return clock } }
  let identity = status
  const { calls, get, render, leave, click } = await mount(t, { status: () => identity }, undefined, undefined, Clock)
  const count = () => calls.filter(c => c.op === 'list').length
  await click('PR')
  await click('Issue')
  assert.equal(count(), 2)
  await leave()
  clock += 30_001
  await render()
  assert.equal(count(), 3)
  await leave()
  identity = { ok: false, code: 'network' }
  await render()
  assert.equal(get('.bgh-row'), null)
  await leave()
  identity = status
  await render()
  assert.equal(count(), 4)
})

test('panel cache evicts older reads, skips oversized results and rejects late writes after invalidation', async t => {
  const { host, leave } = await mount(t)
  const memory = host.slots.get('main').entry.inject().memory
  const { reads } = memory.resume('w2')
  const generation = reads.generation
  for (let i = 0; i < 25; i++) reads.save('page' + i, defaults.list, generation)
  assert.equal(reads.get('page0'), undefined)
  assert.deepEqual(reads.get('page1'), defaults.list)
  reads.save('oversized', { ...issue, body: 'x'.repeat(1_000_001) }, generation)
  assert.equal(reads.get('oversized'), undefined)
  assert.deepEqual(reads.get('page24'), defaults.list)
  await leave()
  host.dispose()
  assert.equal(memory.resume('w2'), undefined)
  assert.equal(reads.get('page24'), undefined)
  reads.save('late', defaults.list, generation)
  assert.equal(reads.get('late'), undefined)
})

test('a changed permission scope replaces cached results and removes write controls', async t => {
  let current = status
  const { get, leave, render, control } = await mount(t, {
    status: () => current,
    list: () => current.readOnly ? { items: [], more: false } : defaults.list,
  })
  assert.ok(control('新建 Issue'))
  await leave()
  current = { ...status, readOnly: true, allowedActions: [] }
  await render()
  assert.equal(get('.bgh-row'), null)
  assert.equal(control('新建 Issue'), undefined)
  assert.match(get('main').textContent, /暂无 Open 状态的 Issue/u)
})

test('Release is lazy, read-only, searchable and cached in the active workspace', async t => {
  const release = {
    id: 1, name: 'Preview', tag: 'v2-beta', url: 'https://github.com/' + repo + '/releases/tag/v2-beta',
    author: 'lin', date: issue.createdAt, prerelease: true, draft: false, body: 'Keyboard fixes',
    assetCount: 0, assets: [], truncated: false,
  }
  const { calls, click, get, control, leave, render, input } = await mount(t, {
    status: { ...status, readOnly: true }, releases: { items: [release], more: false },
  })
  assert.deepEqual(calls.map(x => x.op), ['status', 'list'])
  await click('Release')
  assert.deepEqual(calls.at(-1), { op: 'releases', repo, page: 1 })
  assert.equal(control('新建 Issue'), undefined)
  assert.match(get('.bgh-list').textContent, /Pre-release/u)
  assert.equal(get('.bgh-markdown'), null)
  await click(get('.bgh-row'))
  assert.match(get('.bgh-markdown').textContent, /Keyboard fixes/u)
  assert.equal(get('.bgh-release-notes a').href, release.url)
  await input(get('.bgh-catalog input[type=search]'), 'v3')
  assert.equal(get('.bgh-row'), null)
  await input(get('.bgh-catalog input[type=search]'), 'V2')
  assert.ok(get('.bgh-row'))
  await leave()
  await render()
  assert.equal(control('Release').getAttribute('aria-pressed'), 'true')
  assert.deepEqual(calls.map(x => x.op), ['status', 'list', 'releases', 'status'])
})

test('opening the main panel uses the workspace retaining mainView and aborts reads on unmount', async t => {
  const { calls, signals, unmount } = await mount(t, { list: () => new Promise(() => {}) })
  assert.deepEqual(calls.map(x => x.op), ['status', 'list'])
  assert.equal(calls[0].workspaceId, 'w2')
  assert.equal(calls[1].repo, repo)
  assert.equal(signals[1].aborted, false)
  await unmount()
  assert.ok(signals.every(signal => signal.aborted))
})

test('a signed-out account offers an external terminal command in both languages', async t => {
  const { calls, get, click, host, render } = await mount(t, { status: { ...status, login: null } })
  assert.equal(get('input, textarea'), null)
  assert.match(get('main').textContent, /gh auth login --hostname github.com --web/u)
  host.locale('en')
  await render()
  assert.match(get('main').textContent, /Connect GitHub/u)
  await click('Refresh')
  assert.deepEqual(calls.map(x => x.refresh), [false, true])
})

test('a read-only user sees the list and discussion, and can create a draft without sending', async t => {
  const { calls, get, host, click, control } = await mount(t, { status: { ...status, readOnly: true } })
  assert.equal(control('新建 Issue'), undefined)
  await click(get('.bgh-row'))
  assert.equal(control('更多操作'), undefined)
  assert.equal(control('添加评论'), undefined)
  await click('交给智能体')
  assert.equal(host.starts.length, 1)
  const { id, prompt, whenDraftExists } = host.starts[0]
  assert.equal(id, 'w2')
  assert.equal(whenDraftExists, 'append')
  assert.match(prompt, /https:\/\/github\.com\/octo-lab\/harbor\/issues\/128/u)
  assert.match(prompt, /> Test the keyboard\./u)
  assert.deepEqual(calls.map(x => x.op), ['status', 'list', 'detail', 'notes'])
})

test('draft fallback is copyable when no session matches, without silently choosing the first workspace', async t => {
  const { get, host, click, control } = await mount(t, {}, h => h.workspaces([
    { workspaceId: 'w1', sessionIds: [] }, { workspaceId: 'w3', sessionIds: [] },
  ]))
  await click(get('.bgh-row'))
  await click('把这条评论交给智能体 · @ren')
  assert.equal(host.starts.length, 0)
  assert.ok(control('复制'))
  assert.equal(control('在会话中打开'), undefined)
  assert.match(get('[role=dialog] pre').textContent, /> Test the keyboard\./u)
})

test('preview freezes submitted content and returning to edits revokes the ticket', async t => {
  let release
  const { calls, get, click, control, input } = await mount(t, {
    preview: ({ mutation }) => new Promise(resolve => { release = () => resolve({ ticket: 'one', mutation, login: 'lin', host: 'github.com' }) }),
    dismiss: () => null,
  })
  await click('新建 Issue')
  await input(get('input[aria-label="标题"]'), 'Editor title')
  await input(get('textarea'), 'Hello')
  await click('预览操作')
  assert.ok(get('[role=dialog] [inert]'))
  await act(async () => release())
  assert.equal(control('确认操作').disabled, true)
  await click('确认操作')
  assert.equal(calls.at(-1).op, 'preview')
  await click('返回')
  assert.deepEqual(calls.at(-1), { op: 'dismiss', ticket: 'one' })
  assert.equal(get('textarea').value, 'Hello')
})

test('an asynchronous default branch does not discard a title typed first', async t => {
  let release
  const { get, click, input } = await mount(t, {
    repository: () => new Promise(resolve => { release = () => resolve({ defaultBranch: 'trunk' }) }),
    list: { items: [], more: false },
  })
  await click('PR')
  await click('新建 PR')
  await input(get('input[aria-label="标题"]'), 'Work in progress')
  await act(async () => release())
  assert.equal(get('input[aria-label="目标分支"]').value, 'trunk')
  assert.equal(get('input[aria-label="来源分支"]').value, 'fix/focus')
  assert.equal(get('input[aria-label="标题"]').value, 'Work in progress')
  await input(get('input[aria-label="目标分支"]'), '')
  assert.equal(get('input[aria-label="目标分支"]').value, '')
})

test('jumping from a session skips the list and returns to that session', async t => {
  const { calls, host, click } = await mount(t, {}, h => {
    h.panel(null)
    const [link] = h.references.get('menu').resolve({ sessionId: 'b', url: 'https://github.com/octo-lab/harbor/issues/128' })
    link.run()
  })
  assert.deepEqual(calls.map(x => x.op), ['status', 'detail', 'notes'])
  assert.equal(calls[1].number, 128)
  await click('返回会话')
  assert.equal(host.selections.at(-1), null)
})

test('a handoff from an unrelated enterprise host cannot read a same-named repository', async t => {
  const { calls, get } = await mount(t, {}, h => {
    const { entry } = h.slots.get('conversation.user.text.node')
    entry.inject().open({ sessionId: 'b', host: 'elsewhere.example.test', target: { kind: 'pr', number: 132, repo } })
  })
  assert.deepEqual(calls.map(x => x.op), ['status'])
  assert.match(get('[role=alert]').textContent, /服务器不匹配/u)
})

test('missing gh links to installation, then refreshes into the environment account without credential commands', async t => {
  const { get, click, calls } = await mount(t, {
    status: data => data.refresh ? { ...status, source: 'env', accounts: ['lin', 'mira'] } : { ok: false, code: 'gh-missing' },
  })
  assert.match(get('main').textContent, /未找到 GitHub CLI/u)
  assert.equal(get('main a').href, 'https://cli.github.com/')
  assert.equal(get('input, textarea'), null)
  await click('重试')
  await click('GitHub 账号 · lin')
  const modal = get('[role=dialog]')
  assert.match(modal.textContent, /环境变量/u)
  assert.doesNotMatch(modal.textContent, /gh auth|mira/u)
  assert.equal(modal.querySelector('input, textarea'), null)
  assert.deepEqual(calls.map(data => data.op), ['status', 'status', 'list'])
})

test('refresh re-detects a changed origin within the same DSH workspace and resets the previous filters', async t => {
  const { calls, get, click, input } = await mount(t, {
    status: data => data.refresh ? { ...status, workspace: { ...status.workspace, repo: 'octo-lab/keel' } } : status,
  })
  await input(get('.bgh-catalog input[type=search]'), '#128')
  await click('刷新')
  assert.equal(calls.at(-1).repo, 'octo-lab/keel')
  assert.equal(calls.at(-1).op, 'list')
  assert.equal(get('.bgh-catalog input[type=search]').value, '')
  assert.equal(get('.bgh-repo span').textContent, 'octo-lab/keel')
})

test('detail reloads refresh the hidden catalog only once on return', async t => {
  const { get, click, calls } = await mount(t)
  await click(get('.bgh-row'))
  await click('刷新')
  await click('刷新')
  const count = op => calls.filter(data => data.op === op).length
  assert.equal(count('list'), 1)
  assert.equal(count('detail'), 3)
  await click('Issue')
  assert.equal(count('list'), 2)
  await click(get('.bgh-row'))
  await click('Issue')
  assert.equal(count('list'), 2)
})

test('losing a confirmation response preserves the text and locks resubmission even after editing', async t => {
  const { get, click, control, input, calls } = await mount(t, {
    preview: ({ mutation }) => ({ ticket: 'once', mutation, login: 'lin', host: 'github.com' }),
    confirm: () => undefined,
  })
  await click('新建 Issue')
  await input(get('input[aria-label="标题"]'), 'Issue title')
  await input(get('textarea'), 'Please inspect.')
  await click('预览操作')
  await act(async () => new Promise(resolve => setTimeout(resolve, 620)))
  await click('确认操作')
  assert.match(get('[role=alert]').textContent, /未能确认写入结果/u)
  assert.equal(get('textarea').value, 'Please inspect.')
  await input(get('textarea'), 'Please inspect this.')
  assert.equal(control('预览操作'), undefined)
  assert.equal(control('复制草稿').getAttribute('aria-label'), '复制草稿')
  await click('关闭并刷新')
  await click('继续编辑')
  assert.equal(get('textarea').value, 'Please inspect this.')
  await click('关闭并刷新')
  await click('放弃编辑')
  assert.equal(calls.filter(x => x.op === 'status').length, 2)
  assert.equal(calls.filter(x => x.op === 'confirm').length, 1)
})

test('an ungrouped session never inherits the only unrelated workspace', async t => {
  const { calls } = await mount(t, {}, h => h.workspaces([{ workspaceId: 'w1', sessionIds: ['a'] }]))
  assert.equal(calls[0].workspaceId, undefined)
})

test('a side session follows subagent parents to the workspace row and handles missing and cyclic parents', async t => {
  const rows = {
    a: { id: 'a', retainedBy: {} },
    b: { id: 'b', retainedBy: { mainView: 1 }, origin: 'side', parentId: 'c' },
    c: { id: 'c', retainedBy: {}, origin: 'subagent', parentId: 'a' },
  }
  const { calls, host, render } = await mount(t, {}, h => h.sessions(rows))
  assert.equal(calls[0].workspaceId, 'w1')
  host.sessions({ ...rows, c: { ...rows.c, parentId: 'missing' } })
  await render()
  assert.equal(calls.filter(x => x.op === 'status').at(-1).workspaceId, undefined)
  host.sessions({ ...rows, c: { ...rows.c, parentId: 'b' } })
  await render()
  assert.equal(calls.filter(x => x.op === 'status').at(-1).workspaceId, 'w2')
})

test('plain DSH role rejection when following a link offers a way back to the same session', async t => {
  const { get, calls, click, host } = await mount(t, { status: new Response('forbidden', { status: 403 }) }, h => {
    h.panel(null)
    h.references.get('menu').resolve({ sessionId: 'b', url: 'https://github.com/octo-lab/harbor/issues/128' })[0].run()
  })
  assert.match(get('[role=alert]').textContent, /DSH 所有者权限/u)
  await click('返回会话')
  assert.equal(host.selections.at(-1), null)
  assert.deepEqual(calls.map(x => x.op), ['status'])
})

test('conflicting edits can be copied before refreshing and cannot silently replace newer text', async t => {
  const { get, click, input, control, calls } = await mount(t, {
    detail: { ...issue, labels: ['[REDACTED]'] },
    preview: { ok: false, code: 'conflict' },
  })
  await click(get('.bgh-row'))
  await click('更多操作')
  await click('编辑')
  assert.equal(control('移除 [REDACTED]'), undefined)
  await input(get('textarea'), 'Keep my changes')
  await click('预览操作')
  assert.match(get('[role=alert]').textContent, /内容已改变/u)
  await input(get('textarea'), 'Keep my changes too')
  assert.equal(control('预览操作'), undefined)
  await click('复制草稿')
  await click('关闭并刷新')
  await click('放弃编辑')
  assert.equal(calls.filter(x => x.op === 'confirm').length, 0)
  assert.equal(calls.filter(x => x.op === 'detail').length, 2)
})

test('README previews resolve relative images against the document, keep code inert and ask for external images', async t => {
  const sha = 'a'.repeat(40)
  const content = [
    '![demo](../assets/play%20now.gif?raw=1)', '<img src="./banner.svg" onerror="alert(1)">',
    '[![badge][b]](https://example.org/build)', '[b]: https://img.example.org/badge',
    '![escape](../../demo.gif)', '![encoded](%2E%2E/%2E%2E/demo.gif)', '![bad](//untrusted.example)',
    '![auth](https://user:password@example.org/x)', '![bad](data:image/gif;base64,AAAA)',
    '~~~md', '![code](x.gif)', '~~~', '\x60![inline](y.gif)\x60', '![third](/top.png)',
  ].join('\n\n')
  const { get, document, calls, click } = await mount(t, {
    source: { branch: 'main', head: { sha, tree: sha } }, branches: { items: [] }, tree: { entries: [] },
    readme: { name: 'README.md', path: 'docs/README.md', content },
    image: () => ({ mime: 'image/gif', data: 'R0lGODlh' }),
  })
  assert.deepEqual(calls.filter(c => c.op === 'image'), ['assets/play now.gif', 'docs/banner.svg', 'top.png']
    .map(path => ({ op: 'image', repo, sha, path })))
  assert.equal(document.querySelectorAll('.bgh-picture').length, 4)
  assert.equal(get('.bgh-picture img').src, 'data:image/gif;base64,R0lGODlh')
  assert.equal(get('.bgh-picture img[onerror]'), null)
  assert.equal(get('.bgh-picture img[src^="https"]'), null)
  assert.equal(get('.bgh-picture a').href, 'https://example.org/build')
  await click('加载外部图片 · img.example.org · badge')
  assert.equal(get('.bgh-picture img[src^="https"]').getAttribute('referrerpolicy'), 'no-referrer')
  await click('查看源码')
  assert.equal(get('.bgh-picture'), null)
})

test('README auto-loads GitHub attachment IDs and image hosts without trusting lookalikes', async t => {
  const sha = 'a'.repeat(40)
  const id = '00000000-0000-4000-8000-000000000001'
  const attachment = 'https://github.com/user-attachments/assets/' + id
  const allowed = [attachment, 'https://raw.githubusercontent.com/example/project/main/demo.gif',
    'https://user-images.githubusercontent.com/1/demo.gif', 'https://camo.githubusercontent.com/sample']
  const manual = ['https://github.com/redirect?url=example', attachment + '/other', 'https://github.com/user-attachments/assets/unknown',
    'https://raw.githubusercontent.com.example.org/test.gif', 'https://raw.githubusercontent.com:8080/test.gif',
    'https://github.com.example.org/user-attachments/assets/' + id, 'https://images.example.org/demo.gif']
  const content = [...allowed, ...manual].map((url, i) => i === 0
    ? '<img width="800" height="360" alt="Hosted" src="' + url + '" />' : '![image](' + url + ')').join('\n\n')
  const { document, calls } = await mount(t, {
    source: { branch: 'main', head: { sha, tree: sha } }, branches: { items: [] }, tree: { entries: [] },
    readme: { name: 'README.md', content },
  })
  const images = [...document.querySelectorAll('.bgh-picture img')]
  assert.deepEqual(images.map(img => img.src), allowed)
  assert.ok(images.every(img => img.getAttribute('referrerpolicy') === 'no-referrer'))
  assert.equal(document.querySelectorAll('.bgh-picture button:not(.bgh-zoom)').length, manual.length)
  assert.equal(calls.filter(c => c.op === 'image').length, 0)
})

test('external markdown cannot load images or activate embedded credentials and arbitrary protocols', async t => {
  const code = 'if (![a,b].includes(x)) break'
  const body = ['!![img](https://external.example/image)', '```ts', code, '```',
    '![remote][a]', '[a]: https://external.example/img', '~~~md', '![source](https://example.com)', '~~~'].join('\n')
  const { get, click, document, window } = await mount(t, { detail: { ...issue, body } })
  await click(get('.bgh-row'))
  const rendered = get('.bgh-markdown')
  assert.ok(rendered.textContent.includes(code))
  assert.ok(rendered.textContent.includes('![source](https://example.com)'))
  assert.doesNotMatch(rendered.textContent, /!\[(?:img|remote)\]/u)
  for (const href of ['file:///private', 'https://user:secret@example.com', 'https://not a link', 'dsh-session:test', 'https://ok.test']) {
    const anchor = document.createElement('a')
    anchor.setAttribute('href', href)
    rendered.appendChild(anchor)
    for (const event of ['click', 'auxclick', 'contextmenu', 'dragstart']) {
      const attempt = new window.Event(event, { bubbles: true, cancelable: true })
      anchor.dispatchEvent(attempt)
      assert.equal(attempt.defaultPrevented, href !== 'https://ok.test', event + ' ' + href)
    }
    anchor.remove()
  }
})

for (const cancel of ['typing', 'blur', 'none']) {
  test('Enter runs a keyword search immediately without ever opening a stale row — ' + cancel, async t => {
    const delayed = Promise.withResolvers()
    const { get, input, calls, window } = await mount(t, {
      list: data => data.query ? delayed.promise : defaults.list,
      detail: { ...issue, number: 555, title: 'Fresh' },
    })
    const field = get('.bgh-catalog input[type=search]')
    await act(async () => field.focus())
    await input(field, 'keyword')
    assert.equal(get('.bgh-row'), null)
    const enter = composing => act(async () => {
      field.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, isComposing: composing }))
    })
    await enter(true)
    assert.equal(calls.at(-1).query, '')
    await enter(false)
    assert.equal(calls.at(-1).query, 'keyword')
    if (cancel === 'typing') await input(field, 'another')
    if (cancel === 'blur') await act(async () => field.blur())
    await act(async () => delayed.resolve({ items: [{ ...issue, number: 555 }], more: false }))
    assert.deepEqual(calls.filter(data => data.op === 'detail').map(data => data.number), cancel === 'none' ? [555] : [])
  })
}

test('empty open filter offers all states without claiming a repository has never had issues', async t => {
  const { calls, get, click } = await mount(t, { list: { items: [], more: false } })
  assert.match(get('main').textContent, /暂无 Open 状态的 Issue/u)
  await click('查看全部')
  assert.equal(calls.at(-1).state, 'all')
  assert.match(get('main').textContent, /暂无 Issue/u)
})

test('global repository search is independent of the issue filter and Escape restores it', async t => {
  const { calls, get, input, window } = await mount(t, {
    repos: { items: [{ name: 'lin/notes', private: true, description: 'Notes' }], more: false },
  })
  const local = get('.bgh-catalog input[type=search]')
  await input(local, 'keep')
  const global = get('.bgh-global input[type=search]')
  await input(global, 'notes')
  const press = key => act(async () => global.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true })))
  await press('Enter')
  assert.equal(get('.bgh-catalog').hidden, true)
  assert.equal(calls.find(q => q.op === 'repos').query, 'notes')
  assert.match(get('.bgh-repos').textContent, /lin\/notes/u)
  await press('Escape')
  assert.equal(get('.bgh-catalog').hidden, false)
  assert.equal(local.value, 'keep')
  assert.equal(global.value, '')
})

test('an empty workspace lists accessible repositories inline and opens the selected repo', async t => {
  const { calls, get, click, document } = await mount(t, {
    status: { ...status, workspace: { repo: null, branch: null, remote: null } },
    repos: { items: [
      { name: 'lin/field-notes', private: false, description: 'Notes from building Harbor.' },
      { name: 'octo-lab/keel', private: true, description: '' },
      { name: 'octo-lab/harbor', private: false, description: 'A workspace for local development.' },
    ], more: false },
    list: defaults.list,
  })
  assert.deepEqual(calls.map(call => call.op), ['status', 'repos'])
  assert.match(get('.bgh-repo-home').textContent, /选择一个 GitHub 仓库/u)
  assert.match(get('.bgh-repo-home').textContent, /lin\/field-notes/u)
  assert.match(get('.bgh-repo-home').textContent, /octo-lab\/harbor/u)
  assert.ok(get('.bgh-repo-home input[type=search]'))
  const rows = [...document.querySelectorAll('.bgh-repo-home .bgh-repos .bgh-row')]
  await click(rows.find(row => row.textContent.includes('octo-lab/harbor')))
  assert.equal(calls.at(-1).op, 'list')
  assert.equal(calls.at(-1).repo, 'octo-lab/harbor')
  assert.match(get('.bgh-repository').textContent, /octo-lab\/harbor/u)
  assert.equal(get('.bgh-repo-home'), null)
})

test('inline repository discovery searches by name and loads more pages', async t => {
  const { calls, get, click, input, window } = await mount(t, {
    status: { ...status, workspace: { repo: null, branch: null, remote: null } },
    repos: data => data.query
      ? { items: [{ name: 'octo-lab/search-match', private: false, description: '' }], more: false }
      : data.page === 1
        ? { items: [
          { name: 'lin/alpha', private: false, description: '' },
          { name: 'lin/beta', private: false, description: '' },
        ], more: true }
        : { items: [{ name: 'lin/gamma', private: false, description: '' }], more: false },
    list: defaults.list,
  })
  await click('加载更多')
  assert.deepEqual(calls.filter(call => call.op === 'repos').map(call => [call.query, call.page]),
    [['', 1], ['', 2]])
  assert.match(get('.bgh-repo-home').textContent, /lin\/gamma/u)
  const field = get('.bgh-repo-home input[type=search]')
  await input(field, 'search match')
  await act(async () => field.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
  assert.deepEqual(calls.at(-1), { op: 'repos', query: 'search match', page: 1 })
  assert.match(get('.bgh-repo-home').textContent, /octo-lab\/search-match/u)
  assert.doesNotMatch(get('.bgh-repo-home').textContent, /lin\/alpha/u)
  const beforeRefresh = calls.filter(call => call.op === 'repos').length
  await click('刷新')
  assert.equal(calls.filter(call => call.op === 'repos').length, beforeRefresh + 1)
  assert.deepEqual(calls.at(-1), { op: 'repos', query: '', page: 1 })
})

test('jumping to the final discussion page fetches no intermediate pages and updates the handoff excerpts', async t => {
  const { calls, get, click, host } = await mount(t, {
    detail: { ...issue, comments: 812 },
    notes: ({ page }) => ({
      items: Array.from({ length: page === 41 ? 12 : 20 }, (_, i) => ({
        id: i + 1, author: 'ren', body: 'Page ' + page + ' comment ' + (i + 1),
      })),
      more: page < 41,
    }),
  })
  await click(get('.bgh-row'))
  await click('跳至末页')
  await click('交给智能体')
  assert.deepEqual(calls.filter(x => x.op === 'notes').map(x => x.page), [1, 41])
  assert.match(host.starts[0].prompt, /Page 41 comment 11/u)
  assert.match(host.starts[0].prompt, /Page 41 comment 12/u)
  assert.doesNotMatch(host.starts[0].prompt, /Page 1 |Page 41 comment 10/u)
  await click('从头查看')
  assert.match(get('.bgh-note').textContent, /Page 1 comment 1/u)
  assert.deepEqual(calls.filter(x => x.op === 'notes').map(x => x.page), [1, 41])
})

test('a new comment opens the refreshed last page instead of showing the first 20 again', async t => {
  let total = 40
  const { get, calls, click, input } = await mount(t, {
    detail: () => ({ ...issue, comments: total }),
    notes: ({ page }) => page === 3
      ? { items: [{ id: 41, author: 'lin', body: 'My new comment' }], more: false }
      : defaults.notes,
    preview: ({ mutation }) => ({ ticket: 'post', mutation, login: 'lin', host: 'github.com' }),
    confirm: () => { total++; return { number: issue.number, ignored: [] } },
  })
  await click(get('.bgh-row'))
  await click('添加评论')
  await input(get('textarea'), 'My new comment')
  await click('预览操作')
  await act(async () => new Promise(resolve => setTimeout(resolve, 620)))
  await click('确认操作')
  assert.deepEqual(calls.filter(x => x.op === 'notes').map(x => x.page), [1, 3])
  assert.match(get('.bgh-note').textContent, /My new comment/u)
})

async function setupImport(t, responses = {}, accept = true) {
  const quotes = []
  const composer = {
    sessionId: 'a', useInput: select => select({ draft: 'My existing draft' }),
    inputActions: { insertQuote(text, summary) { quotes.push({ text, summary }); return accept } },
  }
  const ctx = await mount(t, responses, undefined, composer)
  const command = ctx.host.references.get('command')
  const run = () => act(async () => command.ui.run({ sessionId: composer.sessionId }))
  return { ...ctx, composer, quotes, command, run }
}

test('the command targets the invoking composer, stays absent when idle and releases on unmount', async t => {
  const { host, calls, command, get, quotes, run, click, unmount } = await setupImport(t)
  assert.equal(command.name, 'github-issue')
  assert.equal(command.label(), '导入 GitHub Issue')
  assert.equal(command.description(), '在草稿中引用 Issue')
  host.locale('en')
  assert.equal(command.description(), 'Quote an issue in the draft')
  host.locale('zh')
  assert.equal(command.ui.kind, 'action')
  assert.equal(command.available({ sessionId: 'b' }), false)
  command.ui.run({ sessionId: 'b' })
  assert.equal(get('#root').innerHTML, '')
  assert.deepEqual(calls, [])
  assert.equal(command.available({ sessionId: 'a' }), true)
  await run()
  assert.equal(calls[0].workspaceId, 'w1')
  await click(get('.bgh-row'))
  assert.equal(quotes.length, 1)
  assert.equal(quotes[0].summary.body, 'Keep focus\n\nCheck the editor.')
  assert.deepEqual(calls.map(x => x.op), ['status', 'list', 'detail'])
  assert.equal(get('#root').innerHTML, '')
  assert.deepEqual(host.starts, [])
  assert.deepEqual(host.selections, [])
  await unmount()
  assert.equal(command.available({ sessionId: 'a' }), false)
})

test('PR import uses the same session and includes revision metadata without patches', async t => {
  const sha = 'c'.repeat(40)
  const { host, get, click, quotes, calls } = await setupImport(t, {
    detail: { ...issue, pull: { sha, base: 'main', head: 'topic', additions: 4, deletions: 2, files: 3 } },
  })
  await act(async () => host.references.get('github-pr').ui.run({ sessionId: 'a' }))
  await click(get('.bgh-row'))
  assert.equal(calls[1].kind, 'pr')
  assert.equal(calls[2].kind, 'pr')
  assert.match(quotes[0].text, /pull\/\d+[\s\S]*topic → main · c{40} · \+4 −2 · 变更 3/u)
  assert.equal(calls.length, 3)
})

test('changing session aborts a pending import and never inserts into another draft', async t => {
  let complete
  const { composer, run, render, get, click, signals, quotes } = await setupImport(t, {
    detail: () => new Promise(resolve => { complete = resolve }),
  })
  await run()
  await click(get('.bgh-row'))
  const signal = signals.at(-1)
  assert.equal(signal.aborted, false)
  composer.sessionId = 'b'
  await render()
  assert.equal(signal.aborted, true)
  await act(async () => complete(issue))
  assert.deepEqual(quotes, [])
  assert.equal(get('#root').innerHTML, '')
})

test('import supports a pasted issue without a repository and never turns an invalid link into a search', async t => {
  const { run, calls, get, input, quotes, window } = await setupImport(t, {
    status: { ...status, workspace: { repo: null } },
  })
  await run()
  const search = get('input')
  const enter = () => act(async () => search.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
  await input(search, 'https://other.example/owner/project/issues/128')
  await enter()
  assert.match(get('[role=alert]').textContent, /服务器/u)
  assert.equal(calls.length, 1)
  await input(search, 'https://github.com/owner/project/issues/128')
  await enter()
  assert.deepEqual(calls[1], { op: 'detail', repo: 'owner/project', number: 128, kind: 'issue' })
  assert.equal(calls.length, 2)
  assert.equal(quotes[0].summary.title, 'owner/project #128')
})

test('a busy editor refuses insertion without losing the picker or starting a session', async t => {
  const { run, get, click, quotes, host } = await setupImport(t, {}, false)
  await run()
  await click(get('.bgh-row'))
  assert.match(get('[role=alert]').textContent, /当前草稿/u)
  assert.equal(quotes.length, 1)
  assert.deepEqual(host.starts, [])
  await click('关闭')
  assert.equal(get('#root').innerHTML, '')
})

test('a rejected issue search never shows mutation field advice', async t => {
  const { run, get } = await setupImport(t, { list: { ok: false, code: 'validation' } })
  await run()
  assert.match(get('[role=alert]').textContent, /仓库名称、访问权限或搜索条件/u)
  assert.doesNotMatch(get('[role=alert]').textContent, /标题|分支/u)
})

test('a number entered before identity resolves bypasses the initial list and reuses the same search box', async t => {
  const gate = Promise.withResolvers()
  const { run, get, input, calls, window, quotes } = await setupImport(t, { status: () => gate.promise })
  await run()
  assert.ok(get('.bgh-loading .bgh-peek'))
  const search = get('input')
  await input(search, '#128')
  await act(async () => search.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
  assert.deepEqual(calls.map(x => x.op), ['status'])
  assert.equal(get('input'), search)
  await act(async () => gate.resolve(status))
  assert.deepEqual(calls.map(x => x.op), ['status', 'detail'])
  assert.equal(quotes.length, 1)
  assert.equal(get('.bgh-loading'), null)
})

const revision = { ...issue, pull: { sha: 'b'.repeat(40), head: 'topic', base: 'main', files: 1, additions: 3, deletions: 2 } }
test('only my submitted reviews seed a baseline and the browser fallback survives switching tabs', async t => {
  const base = 'a'.repeat(40)
  const { calls, click, get, document, window } = await mount(t, {
    detail: revision, baseline: () => ({ local: true, sha: null }),
    commits: { items: [], more: false },
    notes: { items: [
      { body: 'mine', createdAt: issue.createdAt, id: 1, author: 'lin', state: 'COMMENTED', commit: base },
      { body: 'other', createdAt: issue.createdAt, id: 2, author: 'mira', state: 'APPROVED', commit: 'd'.repeat(40) },
    ], more: false },
    compare: { status: 'diverged', total: 2, items: [], files: [] },
  })
  await click('PR')
  await click(get('.bgh-list .bgh-row'))
  assert.ok(!calls.some(x => x.op === 'baseline'))
  await click('增量复审')
  assert.equal(window.localStorage.length, 0)
  assert.doesNotMatch(get('.bgh-detail').textContent, /dddddddddd/u)
  await click([...document.querySelectorAll('button')].find(node => node.textContent.includes('aaaaaaaaaa')))
  assert.equal(window.localStorage.length, 1)
  assert.match(get('.bgh-detail').textContent, /分叉/u)
  await click('评审')
  await click('增量复审')
  assert.match(get('.bgh-detail').textContent, /分叉/u)
  assert.ok(!calls.some(x => x.op === 'files'))
  assert.equal(calls.find(x => x.op === 'compare').base, base)
})

test('a missing baseline never loads the complete PR patch', async t => {
  const { calls, click, get } = await mount(t, {
    detail: revision, baseline: { local: false, sha: 'f'.repeat(40) }, compare: { ok: false, code: 'not-found' },
  })
  await click('PR')
  await click(get('.bgh-row'))
  await click('增量复审')
  assert.match(get('.bgh-detail').textContent, /基准已失效/u)
  assert.ok(!calls.some(x => x.op === 'files'))
})

test('thread filters cover loaded cursors only and hand off a single thread', async t => {
  const thread = { id: 'A', path: 'first.ts', line: 7, resolved: true, comments: [], patch: '+hello' }
  const { calls, click, get, host } = await mount(t, {
    detail: revision,
    threads: ({ cursor }) => cursor ? {
      items: [thread, { ...thread, id: 'B', resolved: false, outdated: true, path: 'second.ts' }], next: null,
    } : { items: [thread], next: 'cursor1' },
  })
  await click('PR')
  await click(get('.bgh-row'))
  await click('评审线程')
  await click('加载更多')
  assert.equal(get('.bgh-detail').querySelectorAll('.bgh-note').length, 2)
  await click('筛选 · 全部')
  await click('已过时')
  assert.doesNotMatch(get('.bgh-detail').textContent, /first.ts/u)
  await click('交给智能体处理这条意见')
  assert.match(host.starts[0].prompt, /threadId=B/u)
  assert.deepEqual(calls.filter(c => c.op === 'threads').map(c => c.cursor), [null, 'cursor1'])
})
