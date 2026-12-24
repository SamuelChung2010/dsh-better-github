/** Cordis host half. All host services are acquired through the calling scope. */
import { resolveConfig, type PluginConfig } from './config.js'
import { baselines } from './baselines.js'
import { AuthStore } from './auth.js'
import { createRuntime } from './tools/shared.js'
import { createTools, MIXED_TOOLS, WRITE_TOOLS } from './tools/index.js'
import { registerApprovalGate } from './approval.js'
import { panelRoute, PANEL_ROUTE, type Connection } from './routes.js'
import { registerPrompt } from './prompt.js'

export const name = 'dsh-better-github'
export const inject = ['tools']

interface Registry {
  get(id: string): { path: string } | undefined
}

interface WebContext {
  connection: Connection
  get(key: 'workspaceRegistry'): Registry | undefined
  effect(fn: () => () => void, label: string): unknown
}

type HostContext = Parameters<typeof registerApprovalGate>[0] & Parameters<typeof registerPrompt>[0] & {
  tools: { register(tool: unknown): void }
  get?: (name: string) => unknown
  inject(deps: ['connection'], fn: (web: WebContext) => void): unknown
  effect(fn: () => () => void, label: string): unknown
}

export function apply(ctx: HostContext, config?: PluginConfig): void {
  const resolved = resolveConfig(config)
  const lifetime = new AbortController()
  const marks = baselines(() => ctx.get?.('storageDomain'))
  ctx.effect(() => () => marks.close(), name + ': review marks')
  const store = new AuthStore(ctx, resolved)
  ctx.effect(() => () => {
    lifetime.abort()
    store.dispose()
  }, name + ': subprocesses')

  const runtime = createRuntime(resolved, store, ctx, lifetime.signal)
  let changes = 0
  runtime.onWrite = () => { changes++ }
  const tools = createTools(runtime)
  for (const tool of tools) {
    if (resolved.readOnly && WRITE_TOOLS.has(tool.name) && !MIXED_TOOLS.has(tool.name)) continue
    ctx.tools.register(tool)
  }
  if (!resolved.readOnly) ctx.effect(() => registerApprovalGate(ctx, runtime, tools), name + ': approvals')
  registerPrompt(ctx, resolved.readOnly)

  // DSH owns the authenticated transport, the owner check and the registration
  // lifetime, including connection replacement and plugin hot uninstallation.
  ctx.inject(['connection'], (web: WebContext) => {
    const route = panelRoute({
      config: resolved, store, marks, changes: () => changes, onWrite: runtime.onWrite,
      workspacePath: id => web.get('workspaceRegistry')?.get(id)?.path,
    })
    web.effect(() => () => route.dispose(), name + ': panel requests')
    web.connection.fetch.register({
      path: PANEL_ROUTE, methods: ['POST'], requestBody: 'streaming', fetch: route.fetch,
    })
  })
}
