/**
 * `dsh-gh` — GitHub for DeepSeek Harness.
 *
 * The host half owns the credential, the `gh` execution layer, the tool
 * surface, the write-approval gate, the login routes, and the model guidance.
 * The browser half (`lib/client.js`) renders the login button, overlay, and
 * settings card and talks to the routes registered here.
 * @module dsh-gh
 */
import { resolveConfig, type PluginConfig } from './config.js'
import { AuthStore } from './auth.js'
import { createRuntime } from './tools/shared.js'
import { createTools, MIXED_TOOLS, WRITE_TOOLS } from './tools/index.js'
import { registerApprovalGate } from './approval.js'
import { createGhProbe, registerRoutes } from './routes.js'
import { registerPrompt } from './prompt.js'

/** Cordis plugin name; also the profile row id. */
export const name = 'dsh-gh'

/** The tool registry is the only hard requirement. */
export const inject = ['tools']

/** Structural view of the services this plugin optionally consumes. */
interface HostContext {
  tools: { register(tool: unknown): void }
  get?: (name: string) => unknown
  logger?: { info?: (message: string) => void; warn?: (message: string) => void }
  inject: (deps: string[], fn: (ctx: any) => void) => () => void
  effect: (fn: () => (() => void) | void, label: string) => void
  on: (event: string, listener: (...args: any[]) => unknown) => () => void
  webServer?: any
}

/**
 * Activate the plugin.
 * @param ctx - plugin context.
 * @param config - raw plugin configuration from the profile.
 */
export function apply(ctx: HostContext, config?: PluginConfig): void {
  const resolved = resolveConfig(config)
  const store = new AuthStore(ctx as { get?: (name: string) => unknown }, resolved)
  const runtime = createRuntime(resolved, store)

  for (const tool of createTools(runtime)) {
    // Pure writes are absent in a read-only deployment; mixed tools stay and
    // refuse their mutating actions themselves.
    if (resolved.readOnly && WRITE_TOOLS.has(tool.name) && !MIXED_TOOLS.has(tool.name)) continue
    ctx.tools.register(tool)
  }

  if (!resolved.readOnly) {
    ctx.effect(() => registerApprovalGate(ctx as any, resolved), 'dsh-gh: approval gate')
  }

  ctx.effect(() => registerPrompt(ctx as any) ?? (() => {}), 'dsh-gh: system prompt')

  if (resolved.showLoginUi) {
    ctx.effect(() => {
      let dispose: (() => void) | undefined
      const unsubscribe = ctx.inject(['webServer'], (host) => {
        const webServer = host.webServer
        if (webServer === undefined) return
        dispose = registerRoutes({ webServer }, { config: resolved, store, ghProbe: createGhProbe(resolved.host) })
      })
      return () => {
        dispose?.()
        unsubscribe()
      }
    }, 'dsh-gh: login routes')
  }

  ctx.logger?.info?.(`dsh-gh: ${resolved.readOnly ? 'read-only' : 'read/write'} tools ready for ${resolved.host}`)
}
