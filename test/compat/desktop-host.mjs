/**
 * Smoke the installed Windows Desktop Host, without launching the single-instance
 * Electron shell, touching the real profile or connecting to a real GitHub account.
 * Parent and child own a fresh private IPC channel for this test only.
 */
import assert from 'node:assert/strict'
import { spawn, execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, writeFile, readFile } from 'node:fs/promises'
import { join, resolve, dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { createHost, root } from '../visual/host.mjs'

const h = await createHost({ prefix: 'desktop-' })
assert.ok(h.desktop, 'Run this test with the Windows desktop CLI on PATH.')
const { cmd, env, docs } = h.desktop
const runtime = join(dirname(cmd), 'resources/app.asar/dsh')
const ai = join(runtime, 'node_modules/@deepseek-ai')
const profile = join(h.home, 'profiles/desktop')
const artifact = process.env.BGH_ARCHIVE
const source = artifact ? 'file:' + resolve(artifact).replaceAll('\\', '/') : 'link:' + resolve(root)
const init = join(h.base, 'init.mjs')
const credential = randomBytes(32).toString('base64url')
const lifecycle = ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', '@deepseek-ai/dsh-desktop-host']
const plugin = (...params) => h.cli('plugin', '--profile', 'desktop', ...params)
let host
try {
  // DesktopProjectManager.createPluginProfile delegates fresh-profile setup to the shipped initProfile.
  await writeFile(init, `import {initProfile} from ${JSON.stringify(pathToFileURL(join(ai, 'dsh-app-boot/lib/index.js')).href)}
initProfile(${JSON.stringify(profile)}, ${JSON.stringify(lifecycle)})\n`)
  await promisify(execFile)(cmd, ['--expose-internals', init], { env, cwd: h.cwd, windowsHide: true, timeout: 30000 })
  await writeFile(join(profile, 'cordis.patch.yml'), JSON.stringify([
    { id: 'workspace-controller', config: { documentsDirectory: docs } },
    { id: 'remote-config', disabled: true },
  ]))
  await plugin('add', source)
  const manifest = async () => JSON.parse(await readFile(join(profile, 'package.json'), 'utf8'))
  assert.ok((await manifest()).dsh.profile.bundles.includes('dsh-better-github'))
  host = spawn(cmd, ['--expose-internals', join(ai, 'dsh-desktop-host/lib/index.js'), runtime, profile, ''],
    { env, cwd: profile, stdio: ['ignore', 'ignore', 'pipe', 'ipc'], windowsHide: true })
  const address = await new Promise((ok, no) => {
    const timeout = setTimeout(() => no(new Error('Timed out waiting for the desktop host.')), 45000)
    const done = fn => value => { clearTimeout(timeout); fn(value) }
    const fail = done(no)
    host.stderr.resume() // do not persist private IPC, server URLs or host log output
    host.once('error', fail)
    host.once('exit', code => fail(new Error('Desktop Host exited ' + code)))
    host.on('message', message => {
      if (message.type === 'starting') host.send({ type: 'desktop-auth', secret: credential })
      if (message.type === 'fatal') fail(new Error('Desktop Host startup failed: ' +
        message.message.replaceAll(credential, '[hidden]').replace(/\?token=\S+/gu, '').slice(0, 380)))
      if (message.type === 'ready') done(ok)(message.url)
    })
  })
  assert.match(address, /^http:\/\/127\.0\.0\.1:\d+\/$/u)
  // The Client initializes the first-use Workspace through this Remote call.
  // Exercise the same Host path without needing a browser for the host test.
  async function rpc(endpoint, payload) {
    const rpcId = randomBytes(16).toString('hex')
    const res = await fetch(new URL('api/' + endpoint, address), {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
      headers: { 'content-type': 'application/json', cookie: 'dsh-desktop-session=' + credential },
      body: JSON.stringify({ type: 'client-request', rpcId, method: endpoint, payload }),
    })
    assert.equal(res.status, 200)
    const json = await res.json()
    assert.equal(json.rpcId, rpcId)
    return json.result
  }
  const initialized = await rpc('workspace/initializeDefault', { args: {} })
  assert.equal(initialized.ok, true, 'Desktop workspace initialization failed: ' + JSON.stringify(initialized).slice(0, 240))
  const workspaceId = initialized.value.workspace.workspaceId
  assert.equal(typeof workspaceId, 'string')
  // Use the same owner-only, same-origin transport the shell forwards to this private instance.
  const request = async (data, authorized = true) => {
    const res = await fetch(new URL('api/dsh-better-github', address), {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
      headers: { 'content-type': 'application/json', 'x-dsh-better-github': '1',
        ...(authorized ? { cookie: 'dsh-desktop-session=' + credential } : {}) },
      body: JSON.stringify({ data, login: 'lin' }),
    })
    if (!authorized) return res.status
    const json = await res.json()
    assert.equal(json.ok, true, 'Desktop operation failed: ' + json.code)
    return json.value
  }
  assert.ok([401, 403, 404].includes(await request({ op: 'status' }, false)))
  const withoutWorkspace = await request({ op: 'status' })
  assert.deepEqual(withoutWorkspace.workspace, { repo: null, branch: null, remote: null })
  const status = await request({ op: 'status', workspaceId })
  assert.equal(status.login, 'lin')
  assert.equal(status.workspace.repo, 'octo-lab/harbor')
  assert.equal(status.workspace.branch, 'feat/session-search')
  const mark = { op: 'baseline', repo: status.workspace.repo, number: 132 }
  assert.deepEqual(await request(mark), { local: false, sha: null })
  await request({ ...mark, sha: 'a'.repeat(40) })
  assert.equal((await request(mark)).sha, 'a'.repeat(40))
  assert.equal((await request({ op: 'workflows', repo: status.workspace.repo, page: 1 })).items[0].id, 101)
  const target = { kind: 'issue', repo: status.workspace.repo, number: 128 }
  assert.equal((await request({ op: 'detail', ...target })).number, 128)
  const preview = await request({ op: 'preview', mutation: { type: 'comment', ...target, body: '已复测中文输入法，选词后焦点仍在搜索框中。' } })
  assert.equal((await h.fake.calls()).filter(c => c.writing).length, 0)
  assert.equal((await request({ op: 'confirm', ticket: preview.ticket })).number, 128)
  assert.equal((await h.fake.calls()).filter(c => c.writing).length, 1)
  console.log('Desktop Host passed. Anonymous request rejected, workspace resolved and one fake write confirmed.')
  // Exercise the UI served by the real Desktop Host without starting the
  // single-instance shell or registering the system dsh: protocol handler.
  if (process.env.BGH_DESKTOP_UI === '1') {
    const { page, errors } = await h.open(address, {}, view => view.context().addCookies([{
      url: address, name: 'dsh-desktop-session', value: credential, httpOnly: true, sameSite: 'Strict',
    }]))
    const nav = page.getByRole('navigation').first().getByRole('button', { name: 'GitHub', exact: true })
    const command = page.getByRole('button', { name: '添加文件或调用指令' })
    await command.click()
    await page.getByText('在草稿中引用 Issue', { exact: true }).waitFor()
    await page.getByText('导入 GitHub Issue', { exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: /切换仓库 · octo-lab\/harbor/u }).waitFor()
    await page.getByRole('dialog').locator('.bgh-row').filter({ hasText: '#128 ·' }).click()
    const quote = page.locator('[data-composer-quote] [data-quote-preview]')
    await quote.waitFor()
    assert.match(await quote.innerText(), /GitHub #128/u)
    await quote.hover()
    await quote.getByRole('button').click()
    assert.equal(await quote.count(), 0)
    console.log('Desktop Host added and removed an issue quote in the native composer.')
    await nav.click()
    const panel = page.locator('[data-bgh]')
    await panel.getByRole('button', { name: /切换仓库 · octo-lab\/harbor/u }).waitFor()
    await panel.locator('.bgh-source .bgh-markdown').waitFor()
    await panel.getByRole('button', { name: 'Issue', exact: true }).click()
    await panel.locator('.bgh-row').filter({ hasText: '#128 ·' }).click()
    await panel.getByText('已复测中文输入法，选词后焦点仍在搜索框中。', { exact: true }).waitFor()
    assert.equal(await nav.count(), 1)
    assert.deepEqual(errors, [])
    assert.equal((await h.fake.calls()).filter(c => c.writing).length, 1)
    await mkdir(join(root, '.dsh-test/screenshots'), { recursive: true })
    await page.mouse.move(5, 5)
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(300)
    await page.screenshot({ path: join(root, '.dsh-test/screenshots/desktop-host.png'), animations: 'disabled' })
    await page.close()
    console.log('Desktop Host served the actual GitHub panel and displayed the confirmed comment in Chromium.')
  }
  const exited = once(host, 'exit', { signal: AbortSignal.timeout(20000) })
  host.send({ type: 'shutdown' })
  assert.equal((await exited)[0], 0)
  await plugin('remove', 'dsh-better-github')
  assert.equal((await manifest()).dsh.profile.bundles.includes('dsh-better-github'), false)
  console.log('Desktop profile removal passed.')
} finally {
  if (host && host.exitCode === null && host.signalCode === null) {
    const finished = once(host, 'exit')
    host.kill()
    await finished
  }
  await h.dispose()
}
