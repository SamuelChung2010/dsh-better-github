/**
 * Shared fixtures for the end-to-end tests.
 *
 * These tests touch a real GitHub repository and are skipped unless
 * `DSH_GH_E2E=1`. They use the local `gh` login, never a fixture token.
 */
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AuthStore, recordFromToken, validateToken } from '../../dist/auth.js'
import { resolveConfig } from '../../dist/config.js'
import { runGh } from '../../dist/gh.js'
import { createRuntime } from '../../dist/tools/shared.js'
import { createTools } from '../../dist/tools/index.js'

export const ENABLED = process.env.DSH_GH_E2E === '1'
/** The fixture repository kept its pre-rename name; override with DSH_GH_E2E_REPO. */
export const REPO = process.env.DSH_GH_E2E_REPO ?? 'contraliz/dsh-github-e2e'
export const HOST = 'github.com'

/** A unique branch name per run. */
export function branchName(prefix) {
  return `e2e/${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
}

/**
 * Resolve the local `gh` token and build a plugin runtime backed by it.
 * @returns {{ token: string, runtime: object, tools: Map<string, object>, exec: object, store: object }}
 */
export async function fixture() {
  const result = await runGh(['auth', 'token', '--hostname', HOST], { timeoutMs: 15_000 })
  assert.equal(result.code, 0, 'gh must be signed in for the e2e tests')
  const token = result.stdout.trim()
  const check = await validateToken(token, HOST)
  assert.equal(check.ok, true, 'the gh token must be accepted by GitHub')

  const home = await mkdtemp(join(tmpdir(), 'dsh-gh-e2e-'))
  const previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = home
  const config = resolveConfig({ host: HOST, authSources: ['stored'] })
  const store = new AuthStore(undefined, config)
  await store.save(recordFromToken(token, HOST, 'gh', check))
  const runtime = createRuntime(config, store)
  const tools = new Map(createTools(runtime).map((tool) => [tool.name, tool]))
  const exec = { signal: AbortSignal.timeout(180_000) }
  return {
    token,
    runtime,
    tools,
    exec,
    store,
    restore() {
      if (previousHome === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = previousHome
    },
  }
}

/**
 * Call one tool by name.
 * @param tools - the tool map.
 * @param name - tool name.
 * @param args - arguments.
 * @param exec - execution view.
 * @returns the canonical value.
 */
export async function call(tools, name, args, exec) {
  const tool = tools.get(name)
  assert.ok(tool !== undefined, `unknown tool ${name}`)
  return tool.execute(args, exec)
}

/** Retry an async operation while a predicate fails. */
export async function retry(fn, { attempts = 8, delayMs = 1_500 } = {}) {
  let last
  for (let index = 0; index < attempts; index += 1) {
    last = await fn()
    if (last && last.status === 'ok') return last
    await new Promise((resolve) => setTimeout(resolve, delayMs))
  }
  return last
}

/**
 * Delete a branch, ignoring a missing ref.
 * @param branch - branch name.
 * @param token - credential.
 */
export async function deleteBranch(branch, token) {
  await runGh(['api', '--method', 'DELETE', `repos/${REPO}/git/refs/heads/${encodeURIComponent(branch)}`], { token, timeoutMs: 30_000 })
}
