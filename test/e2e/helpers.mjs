import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../../dist/index.js'
import { runGh } from '../../dist/gh.js'
import { createFakeGh } from '../helpers/fake-cli.mjs'
import { isolateGhEnv } from '../helpers/mock-gh.mjs'

export const repo = 'octo-lab/harbor'

/** Boot the shipped host plugin, using the same local CLI for the agent and panel. */
export async function fixture(t, config = {}) {
  isolateGhEnv(t)
  const root = await mkdtemp(join(tmpdir(), 'better-github-e2e-'))
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }))
  const fake = await createFakeGh(root)
  process.env = fake.env(process.env, true)
  assert.match((await runGh(['--version'])).stdout, /harbor-fixture/u)
  const tools = new Map()
  const cleanup = []
  let gate, route
  const host = {
    tools: { register: tool => tools.set(tool.name, tool) },
    on: (event, fn) => { if (event === 'tools/pre-execute') gate = fn; return () => {} },
    get: () => undefined,
    effect(fn) { cleanup.push(fn()) },
    inject(deps, fn) {
      if (deps.includes('connection')) fn(host)
      return () => {}
    },
    connection: { fetch: { register: entry => { route = entry } } },
  }
  apply(host, config)
  t.after(() => cleanup.reverse().forEach(fn => fn()))
  const call = async (data, login = 'lin') => {
    const res = await route.fetch(new Request('http://localhost' + route.path, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-dsh-better-github': '1' },
      body: JSON.stringify({ data, login }),
    }))
    return res.json()
  }
  const invoke = async (name, input, approve = false) => {
    const tool = tools.get(name)
    assert.ok(tool)
    const args = Object.freeze({ repo, ...input })
    const exec = { name, arguments: args, agent: { session: {} }, signal: new AbortController().signal }
    const permit = async () => ({ kind: 'allow' })
    const decision = await (gate ? gate(exec, permit) : permit())
    if (decision.kind === 'ask') {
      if (!approve) return decision
      assert.match(decision.reason, /octo-lab\/harbor/u)
      assert.match(decision.reason, /@lin/u)
    } else if (decision.kind !== 'allow') return decision
    const result = await tool.execute(args, exec)
    assert.deepEqual(JSON.parse(tool.output.render(args, result)[0].text), result)
    return result
  }
  return { fake, tools, call, invoke }
}
