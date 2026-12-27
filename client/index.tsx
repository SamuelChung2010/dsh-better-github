/** The sidebar owns the launcher, keyboard behavior, active state and pinning. */
import * as React from 'react'
import { GitHubIcon } from './ui'
import { dictionaries, type Translate } from './locales'
import { PanelMemory } from './cache'
import { Panel, type Navigation } from './panel'
import { installReferences, type Jump, type ReferenceContext } from './references'
import { installImport, type ImportContext } from './import-issue'

const id = 'dsh-better-github'
export const inject = ['slots', 'locale', 'layout', 'uiWorkspace', 'workspaces']

interface Context extends ReferenceContext {
  slots: {
    register<P>(spec: {
      name: string; id?: string; key?: string; locale: string; order?: number
      label?(): string; inject?(): object
    }, component: React.ComponentType<P>): () => void
    inject(name: string, create: () => () => void): unknown
  }
  locale: { register(ns: string, values: typeof dictionaries): () => void; bind(ns: string): Translate }
  workspaces: { create(input: { path: string }): Promise<{ workspaceId: string }> }
  uiWorkspace: {
    startSession(id: string, options: { prompt: string; whenDraftExists: 'append' }): void
    openWorkspace(id: string): Promise<void>
  }
  layout: { panelInfo: { getSnapshot(): { activePanelId: string | null } }; selectPanel(id: string | null): void }
  effect(fn: () => () => void, label: string): unknown
}

export function apply(ctx: Context & ImportContext) {
  ctx.effect(() => ctx.locale.register(id, dictionaries), id + ': translations')
  const t = ctx.locale.bind(id)
  let navigation: Navigation | undefined
  let incoming: Jump | undefined
  let host = 'github.com'
  installImport(ctx, id, t, GitHubIcon)
  installReferences(ctx, t, jump => {
    incoming = jump
    ctx.layout.selectPanel(id)
  }, () => ctx.layout.panelInfo.getSnapshot().activePanelId === id ? '' : host)
  ctx.slots.inject('main', () => {
    const memory = new PanelMemory()
    const release = ctx.slots.register({
      name: 'main', key: id, locale: id,
      inject: () => ({
        memory, hooks: { locale: ctx.locale },
        restore: () => navigation,
        jump: () => incoming,
        entered: (value: Jump | undefined) => { if (value === incoming) incoming = undefined },
        seenHost: (value: string) => { host = value },
        returnToSession: () => ctx.layout.selectPanel(null),
        remember: (value: Navigation) => { navigation = value },
        openClone: async (path: string) => {
          const { workspaceId } = await ctx.workspaces.create({ path })
          await ctx.uiWorkspace.openWorkspace(workspaceId)
        },
        start: (workspaceId: string, prompt: string) => {
          ctx.uiWorkspace.startSession(workspaceId, { prompt, whenDraftExists: 'append' })
        },
      }),
    }, Panel)
    return () => {
      if (ctx.layout.panelInfo.getSnapshot().activePanelId === id) ctx.layout.selectPanel(null)
      memory.clear()
      navigation = undefined
      incoming = undefined
      release()
    }
  })
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist', id, locale: id, order: 30, label: () => t('panel'),
  }, GitHubIcon))
}
