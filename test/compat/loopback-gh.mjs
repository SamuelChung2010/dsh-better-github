/** Run with node test/compat/loopback-gh.mjs. Requires an installed GitHub CLI. */
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { delimiter, dirname, isAbsolute, join } from 'node:path'
import { test } from 'node:test'

const ip = '127.0.0.1'
const executable = process.platform === 'win32' ? 'gh.exe' : 'gh'
const gh = (process.env.PATH ?? '').split(delimiter).filter(isAbsolute)
  .map(dir => join(dir, executable)).find(existsSync)

test('installed gh handles an empty profile, GET parameters, JSON stdin and HTTP errors on loopback', async t => {
  assert.ok(gh, 'Install GitHub CLI on PATH before running this compatibility check.')
  const dir = await mkdtemp(join(tmpdir(), 'bgh-loopback-'))
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }))
  const query = new URLSearchParams({
    q: 'repo:octo-lab/harbor is:issue assignee:@me "会话 + A&B"', sort: 'updated', order: 'desc', page: '2', per_page: '25',
  })
  const search = '/search/issues?' + query
  const create = '/repos/octo-lab/harbor/issues'
  const paths = new Map([[search, 200], [create, 201], ['/unauthorized', 401], ['/forbidden', 403]])
  const oldRepo = '/repos/octo-lab/old-harbor'
  const current = '/repositories/42'
  paths.set('/job/logs', 302)
  paths.set('/plain', 200)
  paths.set(oldRepo, 301)
  paths.set(current, 200)
  const requests = []
  let blocked = false
  const server = createServer(async (req, res) => {
    // The same listener is the deny-only proxy. Never relay an absolute URL or tunnel.
    if (req.headers.host !== ip + ':' + server.address().port || !paths.has(req.url)) {
      blocked = true
      res.writeHead(403).end()
      return
    }
    let body = ''
    req.setEncoding('utf8')
    for await (const chunk of req) body += chunk
    requests.push({ method: req.method, url: req.url, type: req.headers['content-type'], body })
    const status = paths.get(req.url)
    if (req.url === '/job/logs') return res.writeHead(302, { Location: '/plain' }).end()
    if (req.url === '/plain') return res.writeHead(200, { 'Content-Type': 'text/plain' }).end('job log')
    if (req.url === oldRepo) return res.writeHead(301, { Location: current }).end()
    res.writeHead(status, { 'Content-Type': 'application/json' })
    if (req.url === current) return res.end(JSON.stringify({ full_name: 'octo-lab/harbor' }))
    res.end(JSON.stringify(status >= 400 ? { message: 'Fixture rejected' } : { local: true }))
  })
  server.on('connect', (_, socket) => {
    blocked = true
    socket.destroy()
  })
  server.listen(0, ip)
  await once(server, 'listening')
  t.after(() => server.close())
  const origin = 'http://' + ip + ':' + server.address().port
  // Fresh home, no inherited login, agent, proxy, certificate or git configuration.
  // Numeric loopback destinations need no hostname lookup. The fixture redirects only to a relative path on this loopback server.
  const profile = {
    PATH: dirname(gh), SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR,
    HOME: dir, USERPROFILE: dir, APPDATA: dir, LOCALAPPDATA: dir, TMP: dir, TEMP: dir, TMPDIR: dir,
    XDG_CONFIG_HOME: dir, XDG_CACHE_HOME: dir, XDG_DATA_HOME: dir, GH_CONFIG_DIR: dir,
    GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', GH_NO_EXTENSION_UPDATE_NOTIFIER: '1',
    GH_TELEMETRY: 'false', GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(dir, 'no-config'),
    HTTP_PROXY: origin, HTTPS_PROXY: origin, ALL_PROXY: origin, NO_PROXY: ip,
  }
  function run(args, env, body) {
    return new Promise((resolve, reject) => {
      const child = execFile(gh, args, { cwd: dir, env, timeout: 10_000, windowsHide: true }, (error, stdout, stderr) => {
        if (error && typeof error.code !== 'number') return reject(error)
        resolve({ code: error?.code ?? 0, stdout, stderr })
      })
      child.stdin.on('error', reject)
      child.stdin.end(body && JSON.stringify(body))
    })
  }

  // GH_HOST alone puts a host in gh's known-account scan. Leave it unset for
  // this offline probe. Never retry without --no-refresh on older versions.
  const auth = await run(['auth', 'status', '--hostname', ip, '--json', 'hosts', '--no-refresh'], profile)
  if (auth.code && auth.stderr.includes('unknown flag: --no-refresh')) {
    t.diagnostic('Skipped the empty-profile probe because this gh lacks --no-refresh.')
  } else {
    assert.equal(auth.code, 0)
    assert.deepEqual(JSON.parse(auth.stdout), { hosts: {} })
  }
  assert.equal(requests.length, 0)
  function request(path, body) {
    assert.ok(paths.has(path))
    const args = ['api', origin + path, '--hostname', ip, '--method', body ? 'POST' : 'GET']
    if (body) args.push('--input', '-')
    return run(args, { ...profile, GH_HOST: ip, GH_TOKEN: 'loopback-only', GH_ENTERPRISE_TOKEN: 'loopback-only' }, body)
  }

  const get = await request(search)
  assert.equal(get.code, 0)
  assert.deepEqual(JSON.parse(get.stdout), { local: true })
  assert.equal(requests[0].method, 'GET')
  assert.equal(requests[0].url, search)
  const issue = { title: '测试 & --literal', body: 'First line\n第二行 👋', labels: ['bug'], assignees: [] }
  const post = await request(create, issue)
  assert.equal(post.code, 0)
  assert.equal(requests[1].method, 'POST')
  assert.equal(requests[1].url, create)
  assert.match(requests[1].type, /^application\/json\b/iu)
  assert.deepEqual(JSON.parse(requests[1].body), issue)
  for (const path of ['/unauthorized', '/forbidden']) {
    const result = await request(path)
    assert.notEqual(result.code, 0)
    assert.ok(result.stderr.includes('HTTP ' + paths.get(path)), 'Expected the HTTP status on stderr')
  }
  assert.equal((await request('/job/logs')).stdout.trim(), 'job log')
  const renamed = await request(oldRepo)
  assert.equal(renamed.code, 0)
  assert.equal(JSON.parse(renamed.stdout).full_name, 'octo-lab/harbor')
  assert.deepEqual(requests.slice(-2).map(r => r.url), [oldRepo, current])
  assert.equal(requests.length, paths.size)
  assert.equal(blocked, false, 'Unexpected proxy or outbound request')
})
