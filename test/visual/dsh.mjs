/**
 * Actual installed harness, disposable profile, disposable Chromium, local fake gh.
 * Run all scenarios via npm run test:visual, or pass just one name while debugging.
 */
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { appendFile, cp, mkdir, readFile } from 'node:fs/promises'
import { createHost, root } from './host.mjs'
import { createModel, replyLink } from './model.mjs'

const issueTitle = '在会话列表中搜索标题和消息内容'
const prTitle = '为会话侧栏添加快捷搜索'
const output = resolve(root, '.dsh-test/screenshots')
const selected = process.argv.slice(2)
const scenarios = { browse, writes: editAndPublish, appearance, states, recovery, session, approvals, performance: performanceChecks, lifecycle }
for (const name of selected) assert.ok(Object.hasOwn(scenarios, name), 'Unknown visual scenario ' + name)
const include = name => !selected.length || selected.includes(name)
const model = include('session') || include('approvals') ? await createModel() : undefined
const h = await createHost({ patches: model?.patches }).catch(async error => { await model?.dispose(); throw error })
let page, errors, url, source
const button = (name, node = page) => node.getByRole('button', { name, exact: typeof name === 'string' })
const label = (name, node = page) => node.getByLabel(name, { exact: typeof name === 'string' })
const text = (name, node = page) => node.getByText(name, { exact: typeof name === 'string' })
const nav = name => button(name, page.getByRole('navigation').first())
const dialog = () => page.getByRole('dialog')
const panel = () => page.locator('[data-bgh]')
const detail = () => page.locator('.bgh-detail')
const field = name => name === '描述' ? dialog().getByRole('textbox', { name, exact: true }) : label(name, dialog())
const writes = async () => (await h.fake.calls()).filter(row => row.writing).length
const item = number => page.locator('.bgh-list .bgh-row').filter({ hasText: '#' + number + ' ·' })
const choose = name => page.getByRole('menu').getByText(name, { exact: true }).click()
const safe = value => String(value).replace(/([?&]token=)\S+/gu, '$1[hidden]').slice(0, 1200)
async function capture(name) {
  await page.mouse.move(5, 5)
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(320)
  if (name !== 'failure') {
    const controls = page.locator('[data-bgh] button, .bgh-dialog button')
    const unnamed = await controls.and(page.getByRole('button', { name: '', exact: true }))
      .evaluateAll(nodes => nodes.map(node => node.outerHTML.slice(0, 240)))
    assert.deepEqual(unnamed, [], 'Unnamed buttons on ' + name + ' ' + JSON.stringify(unnamed))
  }
  await page.screenshot({ path: resolve(output, name + '.png'), animations: 'disabled' })
  console.log('  screenshot', name)
}
async function fits() {
  const overflowing = await page.locator('.bgh-pane:visible, .bgh-scroll:visible, .bgh-dialog:visible').evaluateAll(nodes =>
    nodes.filter(node => node.scrollWidth > node.clientWidth + 2).map(node => [node.className, node.scrollWidth, node.clientWidth]))
  assert.deepEqual(overflowing, [])
}
async function open(options) {
  if (page && !page.isClosed()) await page.close()
  ;({ page, errors } = await h.open(url, options))
  await nav('GitHub').waitFor()
  assert.equal(await nav('GitHub').count(), 1)
  assert.equal(await panel().count(), 0)
}
async function launch() {
  await nav('GitHub').click()
  await panel().waitFor()
}
async function verify(name, fn) {
  if (!include(name)) return
  console.log('running', name)
  const started = Date.now()
  await h.fake.reset()
  await fn()
  assert.deepEqual(errors, [])
  assert.equal(h.logs.filter(s => /slot entry .*crash|uncaught|failed to load plugin/iu.test(s)).length, 0)
  console.log('passed', name, Date.now() - started + 'ms', 'fake writes', await writes())
}
async function confirm(expected, screenshot) {
  const before = await writes()
  const preview = button('预览操作', dialog())
  await preview.click()
  const commit = button('确认操作', dialog())
  await commit.waitFor()
  assert.equal(await writes(), before)
  assert.match(await dialog().innerText(), /@lin · github.com/u)
  assert.match(await dialog().innerText(), expected)
  if (screenshot) {
    await commit.and(page.locator(':enabled')).waitFor()
    await capture(screenshot)
  }
  await commit.click()
  await dialog().waitFor({ state: 'hidden' })
  assert.equal(await writes(), before + 1)
  await page.locator('.bgh-detail h1').waitFor()
}
async function action(name) {
  await button('更多操作').click()
  await choose(name)
  await dialog().waitFor()
}
async function dimensions(node) {
  return node.evaluate(element => {
    const { x, y, height, width } = element.getBoundingClientRect()
    const { fontSize, fontWeight, lineHeight } = getComputedStyle(element)
    return { x, y, width, height, fontSize, fontWeight, lineHeight }
  })
}

async function browse() {
  await open()
  // No credentials or owner cookie. DSH must intercept this before our route.
  const response = await fetch(new URL('/api/dsh-better-github', url), {
    method: 'POST', redirect: 'manual',
    headers: { 'content-type': 'application/json', 'x-dsh-better-github': '1' },
    body: JSON.stringify({ data: { op: 'status' } }),
  })
  assert.ok([401, 403, 404].includes(response.status), 'anonymous status ' + response.status)
  assert.equal((await h.fake.calls()).length, 0)
  await nav('自动化任务').click()
  const native = page.getByRole('heading', { name: '自动化任务', exact: true }).first()
  await native.waitFor()
  await capture('native-automations')
  const ref = await dimensions(native)
  await launch()
  await item(128).waitFor()
  const actual = await dimensions(panel().getByRole('heading', { name: 'GitHub' }))
  console.log('  native/plugin headings', ref, actual)
  for (const k of ['x', 'y', 'height']) assert.ok(Math.abs(ref[k] - actual[k]) <= 2, k)
  for (const k of ['fontSize', 'fontWeight', 'lineHeight']) assert.equal(ref[k], actual[k])
  await fits()
  await capture('issues')
  await button(/GitHub 账号 · lin/u).click()
  await text('切换账号', dialog()).waitFor()
  await button('复制命令 · 切换账号 · @mira', dialog()).waitFor()
  await button('复制命令 · 退出登录 · @lin', dialog()).waitFor()
  await capture('account')
  await page.keyboard.press('Escape')
  await button(/切换仓库 · octo-lab\/harbor/u).click()
  await text('octo-lab/keel').waitFor()
  await capture('repositories')
  await field(/搜索仓库/u).fill('octo-lab/keel')
  await field(/搜索仓库/u).press('Enter')
  await text('暂无开放中的议题').waitFor()
  await button('查看全部').click()
  await text('暂无议题').waitFor()
  await button(/切换仓库 · octo-lab\/keel/u).click()
  await text('当前工作区').click()
  await item(128).click()
  await text(/侧栏的交互已提交/u).waitFor()
  await capture('issue')
  await fits()
  await page.keyboard.press('Escape')
  await item(128).waitFor()
  await page.waitForFunction(() => document.activeElement?.classList.contains('bgh-row'))
  const search = label(/搜索议题/u)
  await search.fill('#124')
  await search.press('Enter')
  await text(/深色主题下选中行/u, panel()).last().waitFor()
  await page.locator('.bgh-note').first().waitFor()
  assert.equal(await page.locator('.bgh-markdown img').count(), 0)
  await button('议题').click()
  await page.waitForFunction(() => document.activeElement?.type === 'search')
  await search.press('Escape')
  await item(127).waitFor()
  await search.fill('focus')
  await search.press('Enter')
  await detail().getByRole('heading', { name: /Restore keyboard focus/u }).waitFor()
  await button('议题').click()
  await item(128).waitFor({ state: 'hidden' })
  await item(127).waitFor()
  await search.press('Escape')
  await item(128).waitFor()
  await button(/排序 · 最近更新/u).click()
  await choose('评论最多')
  await button(/排序 · 评论最多/u).waitFor()
  await item(128).waitFor()
  await button('拉取请求').focus()
  await page.keyboard.press('Enter')
  await item(132).waitFor()
  assert.equal(await page.evaluate(() => document.activeElement.innerText), '拉取请求')
  await item(132).click()
  await text(/合并受限/u).waitFor()
  assert.equal(await button('合并').isEnabled(), false)
  await button('评审').click()
  await text('已评论', panel()).waitFor()
  await button('行内评论').click()
  await text(/长列表里/u).waitFor()
  await button(/^变更/u).click()
  await page.locator('.bgh-diff pre').first().waitFor()
  await capture('changes')
  await button('检查').click()
  await button('分析失败的检查').waitFor()
  await capture('checks')
  await fits()
  const idle = (await h.fake.calls()).length
  await page.waitForTimeout(1250)
  assert.equal((await h.fake.calls()).length, idle)
  await button('分析失败的检查').click()
  await panel().waitFor({ state: 'hidden' })
  await page.waitForFunction(() => [...document.querySelectorAll('textarea,[contenteditable="true"]')]
    .some(e => (e.value || e.textContent).includes('Keyboard navigation (Windows)')))
  await capture('handoff')
  await launch()
  await text(prTitle).last().waitFor()
  await button('分析失败的检查').waitFor()
  await button('拉取请求').click()
  await item(132).waitFor()
  assert.equal(await writes(), 0)
}

async function editAndPublish() {
  await open()
  await launch()
  await item(128).waitFor()
  await button('新建议题').click()
  const title = '切换工作区后恢复键盘焦点'
  await field('标题').fill(title)
  const body = '### 复现步骤\n1. 打开命令面板，切换工作区\n2. 按 `Esc` 关闭面板\n\n预期焦点回到**编辑器**。'
  await field('描述').fill(body)
  await button(/^添加\s*标签$/u, dialog()).click()
  await text('accessibility', dialog()).click()
  await button(/^添加\s*标签$/u, dialog()).click()
  await button(/^添加\s*负责人$/u, dialog()).click()
  await text('lin', dialog()).click()
  await button(/^添加\s*负责人$/u, dialog()).click()
  await text('预览', dialog()).click()
  await dialog().getByRole('heading', { name: '复现步骤' }).waitFor()
  await capture('compose')
  await fits()
  // Double click in place. The next button must not receive the second click.
  await button('预览操作', dialog()).dblclick({ delay: 80 })
  await button('确认操作', dialog()).waitFor()
  assert.equal(await writes(), 0)
  assert.match(await dialog().innerText(), /accessibility/u)
  await page.waitForFunction(() => document.activeElement.classList.contains('bgh-summary'))
  await page.keyboard.press('Enter')
  await page.waitForTimeout(650)
  assert.equal(await writes(), 0)
  await button('返回', dialog()).click()
  assert.equal(await field('标题').inputValue(), title)
  await confirm(/切换工作区/u, 'confirm')
  await text(title, panel()).last().waitFor()
  await action('编辑')
  await field('标题').fill(title + '（Windows）')
  await field('描述').fill(body + '\n\n仅在 Windows 上复现。')
  await button(/移除 accessibility/u, dialog()).click()
  await confirm(/已清空/u)
  await panel().getByRole('heading', { name: title + '（Windows）' }).waitFor()
  await button('添加评论').click()
  await field('描述').fill('正在核查焦点。')
  await button('取消', dialog()).click()
  await button('继续编辑').click()
  assert.equal(await field('描述').inputValue(), '正在核查焦点。')
  await confirm(/正在核查焦点/u)
  await text('正在核查焦点。', panel()).waitFor()
  await action('关闭议题')
  await confirm(/已关闭/u)
  await text('已关闭', detail()).waitFor()
  await action('重新打开')
  await confirm(/开放中/u)
  await text('开放中', detail()).waitFor()
  await button('议题').click()
  await button('拉取请求').click()
  await button('新建拉取请求').click()
  await field('标题').fill('更改命令面板关闭时的焦点恢复逻辑')
  await field('描述').fill('Closes #133')
  await page.waitForFunction(() => [...document.querySelectorAll('[role=dialog] input')].some(e => e.value === 'main'))
  assert.equal(await field('来源分支').inputValue(), 'feat/session-search')
  assert.equal(await field('目标分支').inputValue(), 'main')
  // The detected branch is already the source of the open #132.
  await field('来源分支').fill('fix/focus-return')
  await text('创建为草稿', dialog()).click()
  await capture('pull-editor')
  await confirm(/草稿/u)
  await text('草稿', detail()).last().waitFor()
  await action('编辑')
  await field('描述').fill('Fixes #133')
  await confirm(/Fixes #133/u)
  await text('Fixes #133', detail()).waitFor()
  await button('添加评论').click()
  await field('描述').fill('等待复核。')
  await confirm(/等待复核/u)
  await text('等待复核。', detail()).waitFor()
  await action('关闭拉取请求')
  await confirm(/已关闭/u)
  await button('拉取请求').click()
  await item(131).click()
  await button('提交评审').click()
  await field('描述').fill('已验证焦点恢复。')
  await confirm(/aaaaaaaaaaaaaaaa/u)
  await button('评审').click()
  await text('已验证焦点恢复。', detail()).waitFor()
  await button('合并').click()
  await confirm(/压缩合并/u, 'merge')
  await text('已合并', detail()).waitFor()
  const repo = (await h.fake.read()).projects['octo-lab/harbor']
  assert.equal(repo.items.find(x => x.number === 133).state, 'open')
  assert.equal(repo.items.find(x => x.number === 134).state, 'closed')
  assert.equal(repo.items.find(x => x.number === 131).merged, true)
  assert.equal(await writes(), 11)
}

async function appearance() {
  await open({ locale: 'en-US', colorScheme: 'dark', deviceScaleFactor: 1.25, viewport: { width: 1220, height: 840 } })
  await launch()
  await item(128).waitFor()
  await capture('dark-issues')
  await button('New issue').waitFor()
  const scheme = () => panel().evaluate(node => getComputedStyle(node).backgroundColor)
  const dark = await scheme()
  await button('Pull requests').click()
  await item(132).click()
  await button(/^Changes/u).click()
  await page.locator('.bgh-diff pre').first().waitFor()
  await fits()
  await capture('dark-diff')
  await button('Checks').click()
  await button('Investigate failed checks').waitFor()
  await capture('dark-checks')
  await page.setViewportSize({ width: 784, height: 728 })
  await fits()
  await capture('compact-pull')
  await button('Pull requests').click()
  await button(/Switch repository/u).click()
  await text('octo-lab/keel').waitFor()
  await fits()
  await capture('compact-repositories')
  await page.keyboard.press('Escape')
  await button('Issues').click()
  await item(120).waitFor()
  await fits()
  await capture('compact-issues')
  await page.emulateMedia({ colorScheme: 'light' })
  await page.waitForTimeout(500)
  const light = await scheme()
  console.log('  host theme', dark, '→', light)
  assert.notEqual(dark, light)
  await page.setViewportSize({ width: 640, height: 668 })
  await fits()
  await button('New issue').click()
  await dialog().getByRole('textbox', { name: 'Description' }).fill('A long path with no separators: ' + 'a'.repeat(320))
  await text('Preview', dialog()).click()
  await fits()
  await capture('compact-editor')
  await page.keyboard.press('Escape')
  await button('Discard changes').click()
  assert.equal(await writes(), 0)
}

async function states() {
  await open({ deviceScaleFactor: 1.5, viewport: { width: 1040, height: 720 } })
  await launch()
  await item(128).waitFor()
  const refresh = async mode => {
    await h.fake.reset(mode)
    await button('刷新', panel()).click()
    console.log('  refresh', mode)
  }
  await refresh('signed-out')
  await text('连接 GitHub').waitFor()
  assert.equal(await panel().locator('input, textarea').count(), 0)
  assert.match(await panel().innerText(), /gh auth login --hostname github.com --web/u)
  await capture('connect')
  await refresh('network')
  await text(/无法连接 GitHub/u).waitFor()
  await capture('network')
  await h.fake.reset('forbidden')
  await button('重试', panel()).click()
  await text(/没有访问权限/u).waitFor()
  await refresh('empty')
  await text('暂无开放中的议题').waitFor()
  await capture('empty')
  await refresh('switched')
  await button(/GitHub 账号 · mira/u).waitFor()
  await item(128).waitFor()
  await refresh('large')
  await button(/GitHub 账号 · lin/u).waitFor()
  await text(/GitHub 仅返回了部分结果/u).waitFor()
  const list = page.locator('.bgh-list .bgh-row')
  assert.equal(await list.count(), 25)
  await button('加载更多', panel()).click()
  await list.nth(49).waitFor()
  assert.equal(await list.count(), 50)
  await fits()
  await item(128).click()
  const notes = page.locator('.bgh-note')
  await notes.first().waitFor()
  const initial = await notes.count()
  assert.ok(initial < 50)
  await button('加载更多', panel()).click()
  await notes.nth(initial).waitFor()
  await button('跳至末页').click()
  await text('索引复测记录 48', panel()).waitFor()
  await page.waitForFunction(() => document.querySelector('.bgh-note:last-of-type')?.getBoundingClientRect().bottom <= innerHeight + 1)
  assert.equal(await notes.count(), 10)
  await button('从头查看').click()
  await text(/侧栏的交互已提交/u, panel()).waitFor()
  assert.equal(await notes.count(), 20)
  await button('议题').click()
  await button('拉取请求').click()
  await item(132).click()
  await button(/^变更/u).click()
  const patches = page.locator('.bgh-diff')
  await patches.first().waitFor()
  assert.equal(await patches.count(), 10)
  await button('加载更多', panel()).click()
  await patches.nth(19).waitFor()
  assert.equal(await patches.locator('pre').count(), 1)
  await button('检查', panel()).click()
  await panel().getByRole('link', { name: /ci\.example\.invalid/u }).waitFor()
  await text('ci.example.invalid', panel()).waitFor()
  await fits()
  assert.equal(await writes(), 0)
}

async function recovery() {
  await open()
  await launch()
  await item(128).waitFor()
  // The CLI has been switched outside DSH since the panel loaded.
  await h.fake.reset('switched')
  await button('拉取请求').click()
  await text(/登录账号已改变/u).waitFor()
  await button('重试', panel()).click()
  await button(/GitHub 账号 · mira/u).waitFor()
  await item(128).waitFor()
  await h.fake.reset()
  await button('刷新', panel()).click()
  await button(/GitHub 账号 · lin/u).waitFor()
  await item(128).waitFor()
  await button('新建议题').click()
  const code = 'if (![a, b].includes(x)) return'
  const imageSyntax = '![image](https://images.example.invalid/blocked-image.png)'
  const body = ['!![external](https://images.example.invalid/blocked-image.png)', '', '```js', code, imageSyntax, '```', '',
    '![reference][one]', '[one]: https://images.example.invalid/blocked-image.png'].join('\n')
  const title = '确认响应丢失后检查提交结果'
  const requested = []
  page.on('request', request => { if (request.url().includes('blocked-image.png')) requested.push(true) })
  await field('标题').fill(title)
  await field('描述').fill(body)
  await text('预览', dialog()).click()
  const preview = dialog().locator('.bgh-editor-preview')
  await preview.getByText(/includes/u).first().waitFor()
  assert.ok((await preview.innerText()).includes(code))
  assert.ok((await preview.innerText()).includes(imageSyntax))
  assert.equal(await preview.locator('img').count(), 0)
  assert.deepEqual(requested, [])
  await button('预览操作', dialog()).click()
  const operation = '**/api/dsh-better-github'
  await page.route(operation, async route => {
    if (route.request().postDataJSON().data.op !== 'confirm') return route.fallback()
    // Deliver exactly one write to Fake gh and lose only the response.
    const res = await route.fetch()
    assert.equal((await res.json()).ok, true)
    await route.abort('connectionreset')
  })
  await button('确认操作', dialog()).click()
  await text(/未能确认写入结果/u, dialog()).waitFor()
  await page.unroute(operation)
  assert.equal(await field('描述').inputValue(), body)
  assert.equal(await button('确认操作').count(), 0)
  assert.equal(await button('预览操作').count(), 0)
  await button('复制草稿', dialog()).waitFor()
  await capture('recovery')
  await button('关闭并刷新').click()
  await button('放弃编辑').click()
  await text(title, panel()).waitFor()
  assert.equal(await writes(), 1)
}

async function session() {
  await open()
  await launch()
  await item(128).click()
  await text(/侧栏的交互已提交/u).waitFor()
  const before = model.calls
  await button('交给智能体').click()
  await page.waitForFunction(() => [...document.querySelectorAll('textarea,[contenteditable="true"]')]
    .some(e => (e.value || e.textContent).includes('issues/128')))
  assert.equal(model.calls, before)
  await capture('issue-draft')
  // The only model reachable from this isolated profile is the local chat fixture.
  await text('bgh-local').first().waitFor()
  await button('发送消息').click()
  const link = page.locator('a[href="' + replyLink + '"]').last()
  await link.waitFor()
  assert.equal(model.calls, before + 1)
  const chip = button('议题 #128 · octo-lab/harbor')
  await chip.waitFor()
  await button(/^停止/u).first().waitFor({ state: 'hidden' })
  await capture('session')
  const calls = (await h.fake.calls()).length
  await chip.focus()
  await page.keyboard.press('Enter')
  await detail().getByRole('heading', { name: issueTitle }).waitFor()
  await text(/侧栏的交互已提交/u).waitFor()
  assert.ok(!(await h.fake.calls()).slice(calls).some(c => c.target.includes('search/issues')))
  await button('返回会话').click()
  await link.click({ button: 'right' })
  await text('在 GitHub 面板中查看').waitFor()
  await capture('url-menu')
  await text('在 GitHub 面板中查看').click()
  await detail().getByRole('heading', { name: prTitle }).waitFor()
  await button('返回会话').click()
  await chip.waitFor()
  assert.equal(model.calls, before + 1)
  assert.equal(await writes(), 0)
}

async function approvals() {
  for (const approved of [false, true]) {
    await open()
    await launch()
    await item(128).click()
    await text(/侧栏的交互已提交/u).waitFor()
    await button('交给智能体').click()
    await text('bgh-local').first().waitFor()
    await page.waitForFunction(() => [...document.querySelectorAll('textarea,[contenteditable="true"]')]
      .some(e => (e.value || e.textContent).includes('issues/128')))
    // Force one tool-call response from the synthetic loopback model.
    model.requestIssue()
    await button('发送消息').click()
    await button('允许一次').waitFor()
    assert.equal(await writes(), 0)
    const body = await page.locator('body').innerText()
    assert.match(body, /补充输入法组合键测试/u)
    assert.match(body, /octo-lab\/harbor/u)
    if (approved) await capture('agent-approval')
    await button(approved ? '允许一次' : '拒绝').click()
    await button('允许一次').waitFor({ state: 'hidden' })
    await button(/^停止/u).first().waitFor({ state: 'hidden' })
    if (approved) {
      await page.locator('a[href="' + replyLink + '"]').last().waitFor()
      const data = await h.fake.read()
      assert.ok(data.projects['octo-lab/harbor'].items.some(x => x.title === '补充输入法组合键测试'))
    }
    assert.equal(await writes(), Number(approved))
    assert.deepEqual(errors, [])
  }
}

async function performanceChecks() {
  await open()
  const cdp = await page.context().newCDPSession(page)
  const sample = async () => {
    await page.waitForTimeout(450)
    await cdp.send('HeapProfiler.collectGarbage')
    const { usedSize } = await cdp.send('Runtime.getHeapUsage')
    const { nodes, jsEventListeners } = await cdp.send('Memory.getDOMCounters')
    return { heapMiB: +(usedSize / 2 ** 20).toFixed(2), nodes, jsEventListeners }
  }
  async function cycle() {
    await launch()
    await item(128).waitFor()
    await item(128).click()
    await text(/侧栏的交互已提交/u).waitFor()
    await button('议题').click()
    await item(128).waitFor()
    await nav('自动化任务').click()
    await panel().waitFor({ state: 'hidden' })
    assert.equal(await nav('GitHub').count(), 1)
  }
  try {
    for (let i = 0; i < 2; i++) await cycle()
    const before = await sample()
    for (let i = 0; i < 12; i++) await cycle()
    const after = await sample()
    console.log('  full DSH page after GC, 12 cycles', before, '→', after)
    // Regression alarms for leaked panels. The host also lazily caches UI resources.
    assert.ok(after.heapMiB < before.heapMiB + 12)
    assert.ok(after.nodes < before.nodes + 1500)
    assert.ok(after.jsEventListeners < before.jsEventListeners + 500)
    const calls = (await h.fake.calls()).length
    await page.waitForTimeout(1800)
    assert.equal((await h.fake.calls()).length, calls)
    assert.equal(await writes(), 0)
  } finally { await cdp.detach() }
}

async function lifecycle() {
  await open()
  await launch()
  await item(128).waitFor()
  await nav('插件').click()
  await panel().waitFor({ state: 'hidden' })
  await page.waitForTimeout(1000)
  const installed = text('已安装').first()
  if (await installed.isVisible()) await installed.click()
  const mine = text(/dsh-better-github|Better GitHub/iu).first()
  if (await mine.isVisible()) await mine.scrollIntoViewIfNeeded()
  await capture('plugins')
  const toggle = page.getByRole('switch', { name: /DSH Better GitHub/iu })
  assert.equal(await toggle.getAttribute('aria-checked'), 'true')
  await toggle.click()
  await nav('GitHub').waitFor({ state: 'hidden' })
  await toggle.and(page.locator('[aria-checked="false"]')).waitFor()
  await toggle.click()
  await nav('GitHub').waitFor()
  assert.equal(await nav('GitHub').count(), 1)
  await toggle.and(page.locator('[aria-checked="true"]')).waitFor()
  console.log('  hot disable/enable verified')
  await launch()
  await item(128).waitFor()
  await page.close()
  await h.stop()
  url = await h.start()
  await open()
  await launch()
  await item(128).waitFor()
  console.log('  restart verified')
  await page.close()
  await h.stop()
  await h.plugin('remove', 'dsh-better-github')
  url = await h.start()
  ;({ page, errors } = await h.open(url))
  await nav('插件').waitFor()
  assert.equal(await nav('GitHub').count(), 0)
  const status = await page.evaluate(async () => {
    const res = await fetch('/api/dsh-better-github', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-dsh-better-github': '1' },
      body: JSON.stringify({ data: { op: 'status' } }),
    })
    return res.status
  })
  assert.ok([404, 405].includes(status), 'removed route ' + status)
  assert.equal(await writes(), 0)
  console.log('  remove verified, route status', status)
  await page.close()
  await h.stop()
  await h.plugin('add', source)
  // This is the profile created by this run. Check the documented override
  // through the installed bundle and its actual UI, not just resolveConfig().
  await appendFile(resolve(h.home, 'profiles/web/cordis.patch.yml'),
    '\n- id: dsh-better-github\n  config:\n    readOnly: true\n')
  url = await h.start()
  await open()
  await launch()
  await item(128).waitFor()
  await text('只读', panel()).waitFor()
  assert.equal(await button('新建议题', panel()).count(), 0)
  await item(128).click()
  await button('交给智能体').waitFor()
  assert.equal(await button('添加评论', panel()).count(), 0)
  assert.equal(await button('更多操作', panel()).count(), 0)
  const denied = await page.evaluate(async () => {
    const res = await fetch('/api/dsh-better-github', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-dsh-better-github': '1' },
      body: JSON.stringify({ login: 'lin', data: { op: 'preview', mutation: {
        type: 'newIssue', repo: 'octo-lab/harbor', title: 'Blocked by read-only policy', body: '',
      } } }),
    })
    return res.json()
  })
  assert.deepEqual(denied, { ok: false, code: 'read-only' })
  assert.equal(await writes(), 0)
  console.log('  reinstall and profile read-only policy verified')
}

try {
  await mkdir(output, { recursive: true })
  // Link a frozen copy so a concurrent rebuild cannot trigger DSH's plugin watcher.
  const pkg = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'))
  const snapshot = resolve(h.base, pkg.name)
  if (!process.env.BGH_ARCHIVE) {
    await mkdir(snapshot)
    for (const file of ['package.json', ...pkg.files]) {
      await cp(resolve(root, file), resolve(snapshot, file), { recursive: true })
    }
  }
  source = process.env.BGH_ARCHIVE ? 'file:' + resolve(process.env.BGH_ARCHIVE).replaceAll('\\', '/') : 'link:' + snapshot
  await h.plugin('add', source)
  url = await h.start()
  for (const [name, run] of Object.entries(scenarios)) await verify(name, run)
} catch (error) {
  console.error('FAILED', safe(error.stack || error))
  if (page && !page.isClosed()) {
    console.log('visible', safe((await page.locator('body').innerText()).slice(-650)))
    console.log('recent calls', (await h.fake.calls()).slice(-4))
    await capture('failure').catch(() => {})
  }
  console.error('logs', h.logs.slice(-4).map(safe), errors?.map(safe))
  process.exitCode = 1
} finally {
  try { await h.dispose() } finally { await model?.dispose() }
}
