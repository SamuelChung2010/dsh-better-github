import assert from 'node:assert/strict'
import { registerApprovalGate } from '../../dist/approval.js'
import { AuthStore } from '../../dist/auth.js'
import { resolveConfig } from '../../dist/config.js'
import { createTools } from '../../dist/tools/index.js'
import { createRuntime } from '../../dist/tools/shared.js'
import { mockGh, signedIn } from './mock-gh.mjs'

export const repo = 'octo-lab/harbor'
export const repository = { full_name: repo, default_branch: 'main' }
export const repositoryPath = 'repos/' + repo
export const issue = { number: 128, repository_url: 'https://api.github.com/repos/' + repo }
export const pullView = { number: 131, url: 'https://github.com/' + repo + '/pull/131' }
export const sha = 'a'.repeat(40)
export const pr = {
  number: 131, state: 'open', head: { sha, ref: 'feature' },
  base: { ref: 'main', repo: { full_name: repo } }, node_id: 'PR_131',
}
export const response = value => ({ stdout: JSON.stringify(value) })

/** Capture DSH's pre-execute waterfall and isolate every gh subprocess in this test. */
export function agentHost(t, handler = () => response({}), raw = {}, host = {}) {
  let login = 'octocat'
  let listener
  const calls = mockGh(t, (args, input) => {
    if (args[0] === 'auth') return signedIn(login)
    const index = args.indexOf('--method')
    return handler({
      args, input, path: args[1], method: index < 0 ? undefined : args[index + 1],
      body: input ? JSON.parse(input) : undefined,
    })
  })
  const lifetime = new AbortController()
  const config = resolveConfig(raw)
  const store = new AuthStore(undefined, config)
  const runtime = createRuntime(config, store, host, lifetime.signal)
  const definitions = createTools(runtime)
  const tools = Object.fromEntries(definitions.map(tool => [tool.name, tool]))
  const dispose = registerApprovalGate({
    on(name, fn) {
      assert.equal(name, 'tools/pre-execute')
      listener = fn
      return () => {}
    },
  }, runtime, definitions)
  t.after(() => {
    dispose()
    lifetime.abort()
    store.dispose()
  })
  const execution = (name, args = {}) => ({
    name, arguments: Object.freeze(args), token: Symbol('call'),
    agent: { session: { header: {} } }, signal: new AbortController().signal,
  })
  const ask = (exec, next = async () => ({ kind: 'allow' })) => listener(exec, next)
  const run = exec => tools[exec.name].execute(exec.arguments, exec)
  const approved = async (name, args) => {
    const exec = execution(name, args)
    const decision = await ask(exec)
    assert.equal(decision.kind, 'ask', decision.reason)
    // DSH fuses the caller signal before dispatch but keeps the original execution.
    exec.signal = AbortSignal.any([exec.signal])
    return run(exec)
  }
  const reads = () => calls.filter(call => call.args[0] !== 'auth')
  const writes = () => reads().filter(({ args }) =>
    args[0] === 'api' && args[args.indexOf('--method') + 1] !== 'GET' && args[1] !== 'graphql')
  return {
    runtime, tools, calls, reads, writes, execution, ask, run, approved, dispose, lifetime,
    switchAccount(value) { login = value },
    read(name, args) { return run(execution(name, args)) },
  }
}
