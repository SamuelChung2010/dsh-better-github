/** Actual DSH, isolated profile, private test browser and local-only GitHub fixture. */
import { spawn, execFile } from 'node:child_process'
import { once } from 'node:events'
import { access, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { delimiter, basename, join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { chromium } from 'playwright-core'
import { createFakeGh } from '../helpers/fake-cli.mjs'

const execute = promisify(execFile)
export const root = fileURLToPath(new URL('../../', import.meta.url))

async function executable() {
  if (process.env.BGH_DSH_CLI) {
    const bin = process.env.BGH_DSH_BIN || process.execPath
    const cli = resolve(process.env.BGH_DSH_CLI)
    await access(cli)
    return [bin, cli]
  }
  if (process.platform !== 'win32' || process.env.BGH_DSH_BIN) {
    return [process.env.BGH_DSH_BIN || 'dsh']
  }
  // The Desktop CLI is a batch shim. Invoke its Node-mode Electron binary
  // directly to avoid cmd.exe escaping and to own the lifetime of the server.
  const { stdout } = await execute('where.exe', ['dsh.cmd'], { windowsHide: true })
  const base = resolve(dirname(stdout.trim().split(/\r?\n/)[0]), '../../../..')
  const command = join(base, 'DeepSeek Harness.exe')
  const cli = join(base, 'resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js')
  await access(command)
  return [command, '--expose-internals', cli]
}

export async function createHost({ patches = [], prefix = 'visual-' } = {}) {
  if (!/^[a-z]+-$/u.test(prefix)) throw new Error('Invalid temporary directory prefix.')
  const scratch = join(root, '.dsh-test')
  await mkdir(scratch, { recursive: true })
  const base = await mkdtemp(join(scratch, prefix))
  const fake = await createFakeGh(base)
  const [cmd, ...args] = await executable()
  const home = join(base, 'home')
  const docs = join(base, 'documents')
  const cwd = join(docs, 'deepseek-harness', 'default-workspace')
  await mkdir(cwd, { recursive: true })
  const env = fake.env(Object.fromEntries(Object.entries(process.env).filter(([name]) =>
    !/TOKEN|KEY|SECRET|PASSWORD|^DSH_|^GIT_|^ELECTRON_|^NODE_OPTIONS|^NPM_CONFIG_|_PROXY$/iu.test(name))))
  env.NO_PROXY = '127.0.0.1,localhost'
  if (patches.length) env.BGH_VISUAL_MODEL_KEY = 'local-fixture'
  env.DSH_HOME = home
  env.DO_NOT_TRACK = '1'
  env.PNPM_HOME = join(base, 'pnpm')
  env.npm_config_store_dir = join(base, 'store')
  env.npm_config_cache = join(base, 'cache')
  env.npm_config_offline = 'true'
  env.GIT_ALLOW_PROTOCOL = 'file'
  if (process.env.BGH_DSH_CLI) {
    // Keep the fixture gh ahead of Node and the system PATH.
    const parts = env.PATH.split(delimiter)
    parts.splice(1, 0, dirname(cmd))
    env.PATH = parts.join(delimiter)
  }
  if (args.includes('--expose-internals')) env.ELECTRON_RUN_AS_NODE = '1'
  const opts = { cwd, env, windowsHide: true, timeout: 90000 }
  const { stdout } = await execute('gh', ['--version'], opts)
  if (!stdout.includes('harbor-fixture')) throw new Error('Fake gh is not first on PATH.')
  await execute('git', ['init', '--initial-branch=feat/session-search'], opts)
  await execute('git', ['remote', 'add', 'origin', 'https://github.com/octo-lab/old-harbor.git'], opts)
  const patch = join(base, 'visual.yml')
  await writeFile(patch, JSON.stringify([
    { id: 'workspace-controller', config: { documentsDirectory: docs } },
    ...(process.env.BGH_DSH_CLI ? [{ id: 'remote-config', disabled: true }] : []),
    ...patches,
  ]))
  const cli = (...params) => execute(cmd, [...args, ...params], opts)
  const plugin = (...params) => cli('plugin', '--profile', 'web', ...params)
  const logs = []
  let child, browser
  async function start() {
    if (child) throw new Error('Already running')
    const server = child = spawn(cmd, [...args, 'web', '--patch', patch, '--no-open', '--host', '127.0.0.1', '--port', '0'],
      { cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    return new Promise((ok, no) => {
      let capture = ''
      const timeout = setTimeout(() => no(new Error('DSH start timed out. ' + logs.join('\n').slice(-1000))), process.env.BGH_DSH_CLI ? 150000 : 45000)
      for (const stream of [server.stdout, server.stderr]) stream.on('data', data => {
        capture = (capture + data).slice(-16384)
        const ready = /http:\/\/127\.0\.0\.1:\d+\/\?token=[\w.-]+/u.exec(capture)
        if (ready) { clearTimeout(timeout); ok(ready[0]); capture = '' }
        else if (/error|fail|better-github/iu.test(data)) logs.push(String(data).replace(/\?token=\S+/gu, '').slice(0, 1400))
      })
      server.once('error', error => { clearTimeout(timeout); no(error) })
      server.once('exit', code => {
        clearTimeout(timeout)
        no(new Error('DSH exit ' + code + ' ' + logs.slice(-3).join('\n')))
      })
    })
  }
  async function stop() {
    if (child && child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit')
      child.kill()
      await exited
    }
    child = undefined
  }
  async function open(url, settings = {}, beforeNavigate) {
    browser ??= await chromium.launch({
      ...(process.env.BGH_CHROMIUM ? { executablePath: process.env.BGH_CHROMIUM } : { channel: 'chrome' }),
      headless: true,
    })
    const page = await browser.newPage({ viewport: { width: 1360, height: 860 }, locale: 'zh-CN', colorScheme: 'light', ...settings })
    page.setDefaultTimeout(process.env.BGH_DSH_CLI ? 60000 : 30000)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => {
      if (message.type() === 'error' || /better-github/iu.test(message.text())) {
        logs.push(message.text().replace(/\?token=\S+/gu, '').slice(0, 680))
      }
    })
    // The mock harness never needs remote images, resources or credentials.
    await page.route('**/*', route => {
      const u = new URL(route.request().url())
      return u.origin === new URL(url).origin ? route.continue() : route.abort()
    })
    await beforeNavigate?.(page)
    await page.goto(url)
    await page.getByRole('navigation').first().waitFor()
    const next = page.getByRole('button', { name: /^(继续|Continue)$/u }).first()
    // First-run disclosure may arrive after the sidebar on a busy Windows host.
    await next.waitFor({ timeout: 3400 }).catch(() => {})
    if (await next.isVisible()) await next.click()
    else await page.addLocatorHandler(next, async () => { await next.click() }, { times: 1 })
    await page.getByRole('treeitem').first().waitFor({ timeout: process.env.BGH_DSH_CLI ? 120000 : 30000 })
    const welcome = page.getByRole('dialog').getByRole('button', { name: /^(关闭|Close)$/u }).first()
    await welcome.waitFor({ timeout: 2000 }).catch(() => {})
    if (await welcome.isVisible()) await welcome.click()
    // A late disclosure can also delay the host's sign-in prompt. Leave plugin dialogs alone.
    const signIn = page.getByRole('dialog').filter({ hasText: /添加 API Key|Add API key/iu })
    await page.addLocatorHandler(signIn, async () => {
      await signIn.getByRole('button', { name: /^(关闭|Close)$/u }).first().click()
    }, { times: 1 })
    await page.keyboard.press('Escape')
    return { page, errors }
  }
  return {
    base, home, cwd, fake, cli, plugin, logs, start, stop, open,
    desktop: args.includes('--expose-internals') ? { cmd, env, docs } : undefined,
    async dispose() {
      try { await browser?.close() } finally { await stop() }
      // Only remove this run's fresh tree, never a redirected profile or the shared output.
      const owned = await realpath(base)
      if (dirname(owned) !== await realpath(scratch) || basename(owned) !== basename(base) || !basename(owned).startsWith(prefix)) {
        throw new Error('Refusing to remove a redirected test profile.')
      }
      await rm(owned, { recursive: true, maxRetries: 5, retryDelay: 150 })
    },
  }
}
