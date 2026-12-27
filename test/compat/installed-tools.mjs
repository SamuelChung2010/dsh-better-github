/**
 * Optional compatibility check for a trusted local DSH Desktop installation.
 * Run after building the plugin, with node --test test/compat/installed-tools.mjs.
 * The Electron app and user profile stay closed. See README.md in this directory.
 */
import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import { closeSync, existsSync, openSync, readFileSync, readSync } from 'node:fs'
import { registerHooks, syncBuiltinESMExports } from 'node:module'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { test } from 'node:test'

const builds = new Map([
  ['0.3.0-rc.4', '63fc956a03bd0f5959dc06614651ee8016a6b53e'],
  ['0.3.0-rc.5', '2166715e06e8545311716ac63f070f8ee8edcb19'],
  ['0.4.0-rc.1', 'ffc697bec91f2534da31a64de8202ae0f2deae60'],
])
let version

function archivePath() {
  if (process.env.DSH_APP_ASAR) {
    assert.ok(isAbsolute(process.env.DSH_APP_ASAR), 'DSH_APP_ASAR must be the absolute path of a trusted official installation.')
    return process.env.DSH_APP_ASAR
  }
  const candidates = [
    join(homedir(), 'AppData/Local/Programs/DeepSeek Harness/resources/app.asar'),
    '/Applications/DeepSeek Harness.app/Contents/Resources/app.asar',
  ]
  const archive = candidates.find(path => existsSync(path))
  assert.ok(archive, 'Set DSH_APP_ASAR to the absolute path of the official desktop app.asar.')
  return archive
}

/** Read only the package metadata and the selected compiled modules, without unpacking to disk. */
function installedModules() {
  const modules = process.env.BGH_COMPAT_MODULES
  if (modules) {
    assert.ok(isAbsolute(modules), 'Use the absolute path of a trusted node_modules directory.')
    const base = pkg => join(modules, '@deepseek-ai/dsh-' + pkg)
    for (const pkg of ['tools', 'error', 'scope', 'util-values']) {
      const meta = JSON.parse(readFileSync(join(base(pkg), 'package.json'), 'utf8'))
      assert.equal(meta.name, '@deepseek-ai/dsh-' + pkg)
      version ??= meta.version
      assert.ok(builds.has(version))
      assert.equal(meta.version, version)
    }
    return toolModules((pkg, file = 'index.js') => readFileSync(join(base(pkg), 'lib', file), 'utf8'))
  }
  const fd = openSync(archivePath(), 'r')
  try {
    function read(offset, length) {
      assert.ok(Number.isSafeInteger(offset) && offset >= 0)
      assert.ok(Number.isSafeInteger(length) && length > 0 && length < 64 * 1024 * 1024)
      const buffer = Buffer.alloc(length)
      assert.equal(readSync(fd, buffer, 0, length, offset), length, 'Incomplete ASAR record')
      return buffer
    }
    const header = read(0, 16)
    const start = header.readUInt32LE(4) + 8
    const length = header.readUInt32LE(12)
    assert.ok(start >= 16 + length)
    const root = JSON.parse(read(16, length).toString('utf8'))
    function source(path) {
      const entry = path.split('/').reduce((parent, name) => parent?.files?.[name], root)
      assert.ok(entry && !entry.unpacked && !entry.link, 'Missing packaged file ' + path)
      return read(start + Number(entry.offset), entry.size).toString('utf8')
    }
    const meta = JSON.parse(source('package.json'))
    assert.equal(meta.name, '@deepseek-ai/dsh-desktop')
    version = meta.version
    assert.ok(builds.has(version), 'Review the DSH tool contract before updating this optional test.')
    assert.equal(meta.dshBuildCommit, builds.get(version), 'The installed desktop build differs from the verified revision.')
    const lib = (pkg, file = 'index.js') => source('dsh/node_modules/@deepseek-ai/dsh-' + pkg + '/lib/' + file)
    return toolModules(lib)
  } finally {
    closeSync(fd)
  }
}

function toolModules(lib) {
  const pipeline = lib('tools', 'pipeline.js')
  const shared = /from "\.\/(shared-[\w-]+\.js)"/u.exec(pipeline)?.[1]
  const check = /\b(\w+) as assertObjectJsonSchema\b/u.exec(lib('tools'))?.[1]
  assert.ok(shared && check, 'Unsupported tool bundle layout.')
  return {
    check,
    modules: new Map([
      ['probe:pipeline', pipeline],
      ['./' + shared, lib('tools', shared)],
      ['@deepseek-ai/dsh-error', lib('error')],
      ['@deepseek-ai/dsh-scope', lib('scope')],
      ['@deepseek-ai/dsh-util-values', lib('util-values')],
      // Scope routing only needs Cordis' filter symbol. Do not bootstrap a host or an LLM.
      ['@deepseek-ai/cordis', "export const Context={ filter: Symbol('filter') }"],
      ['@deepseek-ai/dsh-llm', [
        "export { HarnessError } from '@deepseek-ai/dsh-error'",
        "export function createToolResultMessage() { throw Error('Unexpected LLM transcript write') }",
      ].join('\n')],
    ]),
    shared: './' + shared,
  }
}

test('installed DSH registry and execution pipeline enforce native one-shot approvals', async t => {
  // node --test isolates this process. No plugin call here may consult real gh or Git.
  for (const key of Object.keys(process.env)) {
    if (/^(?:GH_|GITHUB_|DSH_|DEEPSEEK_)/iu.test(key) && key !== 'DSH_APP_ASAR') delete process.env[key]
  }
  const originalSpawn = childProcess.spawn
  childProcess.spawn = () => { throw new Error('Unexpected external process in compatibility test') }
  syncBuiltinESMExports()
  const { modules, shared, check } = installedModules()
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (modules.has(specifier)) return { url: 'installed:' + specifier, shortCircuit: true }
      if (context.parentURL?.startsWith('installed:')) throw new Error('Unexpected DSH import ' + specifier)
      return next(specifier, context)
    },
    load(url, context, next) {
      if (url.startsWith('installed:')) return { source: modules.get(url.slice(10)), format: 'module', shortCircuit: true }
      return next(url, context)
    },
  })
  // Import by the official public names. Only the raw JSON Schema check is an internal export.
  const { ToolEntries, ToolExecutionPipeline } = await import('probe:pipeline')
  const assertObjectJsonSchema = (await import(shared))[check]
  const { agentHost, repo, repository, repositoryPath, response } = await import('../helpers/agent-host.mjs')
  const host = agentHost(t, ({ path }) => response(path === repositoryPath
    ? repository : { number: 1, state: 'open', html_url: 'https://github.invalid/' + repo + '/issues/1' }))
  const registry = new ToolEntries('DSH Better GitHub compatibility check')
  const remove = Object.values(host.tools).map(definition => {
    assertObjectJsonSchema(definition.parameters)
    return registry.register(definition)
  })
  t.after(() => {
    for (const dispose of remove) dispose()
    hooks.deregister()
    childProcess.spawn = originalSpawn
    syncBuiltinESMExports()
  })
  assert.equal(remove.length, 20)

  let outcome = null
  let prompts = 0
  const ctx = {
    tools: { checkGuards() {} },
    async waterfall(_carrier, event, ...args) {
      return event === 'tools/pre-execute' ? host.ask(...args) : args.at(-1)()
    },
    get(name) {
      if (name !== 'approval' || !outcome) return undefined
      return {
        async request(req) {
          prompts++
          assert.match(req.displayReason.zh, /创建 Issue/u)
          assert.match(req.displayReason.en, /Create issue/u)
          assert.ok(req.reason.includes(repo))
          return outcome
        },
      }
    },
  }
  const pipeline = new ToolExecutionPipeline(ctx, registry)
  for (outcome of [null, 'rejected', 'cancelled', 'unavailable', 'allowed-once']) {
    const prep = await pipeline.prepare({
      name: 'bgh_issue_create', callId: 'reusable-call-id', arguments: { repo, title: 'Example' },
      signal: new AbortController().signal, agent: { session: { header: {} } },
    })
    if (outcome === 'allowed-once') {
      assert.equal(prep.kind, 'dispatch', JSON.stringify(prep.result))
      assert.ok(Object.isFrozen(prep.exec.arguments))
      const dispatched = await pipeline.dispatch(prep.exec)
      assert.equal(dispatched.result.value?.status, 'ok', JSON.stringify(dispatched.result))
      assert.equal(dispatched.result.value.number, 1)
      assert.equal(host.writes().length, 1)
    } else {
      assert.equal(prep.kind, 'post-result', JSON.stringify(prep.result))
      assert.equal(prep.result.isError, true)
      assert.equal(host.reads().length, 0)
      assert.equal(host.writes().length, 0)
    }
  }
  assert.equal(prompts, 4)
  assert.deepEqual(host.reads().map(call => call.args[1]), [repositoryPath, repositoryPath + '/issues'])
  assert.ok(host.calls.every(call => !Object.keys(call.options.env).some(key => /^(?:GH|GITHUB)_(?:ENTERPRISE_)?TOKEN$/iu.test(key))))
  t.diagnostic('DSH ' + version + ' · 20 schemas · 4 non-grants · 1 simulated write')
})
