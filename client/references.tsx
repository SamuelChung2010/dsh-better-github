import * as React from 'react'
import { ReferenceChip, UserTextRun } from '@deepseek-ai/dsh-client-ui-primitives'
import type { Target } from '../src/contracts'
import { dictionaries, type Translate } from './locales'

interface Destination { host: string; target: Target }
export interface Jump extends Destination { sessionId: string }
const id = 'dsh-better-github.link'
const introductions = new Set<string>(Object.values(dictionaries).flatMap(strings =>
  (['taskIssue', 'taskPr', 'taskNote', 'taskComment', 'taskCheck'] as const).map(key => strings[key])))

/** Parse only a canonical GitHub object, never an arbitrary navigation address. */
function destination(url: string): Destination | undefined {
  if (url.length > 510 || /gh[pousr]_|github_pat_/iu.test(url)) return
  const match = /^https:\/\/([a-z0-9.-]{1,253})\/([a-z\d][a-z\d_-]{0,99})\/([a-z\d_.-]{1,100})\/(issues|pull)\/([1-9]\d{0,9})$/iu.exec(url)
  if (!match) return
  const [, host, owner, name, type, raw] = match
  if (!host || !name || !type || name === '.' || name === '..' || Number(raw) > 2147483647) return
  if (!host.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/iu.test(label))) return
  return { host: host.toLowerCase(), target: { repo: owner + '/' + name, kind: type.toLowerCase() === 'pull' ? 'pr' : 'issue', number: Number(raw) } }
}

/** Registration is purely textual. No host lookups, persistence or model requests while reading messages. */
const rule = {
  id, order: 50,
  match(text: string, from: number) {
    const links = /^https:\/\/[^\s]{1,502}$/gmu
    links.lastIndex = from
    for (let next = links.exec(text); next; next = links.exec(text)) {
      const start = next.index, end = links.lastIndex
      const data = destination(next[0])
      if (!data) continue
      // Leave fenced examples, quoted discussion and ordinary prose unchanged.
      const newline = text[start - 2] === '\r' ? 2 : 1
      const before = start ? text.slice(Math.max(0, start - 256), start - newline).split('\n').pop() : undefined
      const single = start === 0 && end === text.length && data.host === 'github.com'
      // Keep navigation independent of the editable task sentence. Retain the
      // old translated introduction as a fallback for previously sent drafts.
      const { kind, number, repo } = data.target
      const titles = kind === 'pr' ? ['PR'] : [dictionaries.zh.oneIssue, dictionaries.en.oneIssue]
      const header = titles.some(title => before === title + ' #' + number + ' · ' + repo)
      if (header && before) {
        const first = start - before.length - newline
        if (first >= from) return { id, start: first, end, data }
      }
      if (single || (before && introductions.has(before))) return { id, start, end, data }
    }
  },
}

type Open = (jump: Jump) => void
interface ReferenceProps {
  node: { data: Destination }
  raw: string
  sessionId: string
  interactive: boolean
  open: Open
}

function Reference({ node, raw, sessionId, interactive, open }: ReferenceProps) {
  if (!interactive) return <UserTextRun text={raw} />
  const { host, target } = node.data
  const prefix = host === 'github.com' ? '' : host + '/'
  const [heading, link] = raw.split(/\r?\n/u)
  const label = link && heading ? heading : prefix + target.repo + ' #' + target.number
  return <ReferenceChip appearance="file" title={link ?? raw} label={label}
    onActivate={() => open({ sessionId, host, target })} />
}

interface Scope {
  effect(create: () => () => void, label: string): unknown
  slots: {
    inject(name: string, make: () => () => void): unknown
    register(config: { name: string; key: string; priority: number; inject(): { open: Open } }, component: typeof Reference): () => void
  }
  uiConversation: { userText: { register(spec: typeof rule): () => void } }
  contextMenus: { register(config: {
    id: string; target: 'url'; order: number
    resolve(data: { sessionId?: string; url: string }): { id: string; label: string; run(): void }[]
  }): () => void }
}

export interface ReferenceContext {
  inject(services: string[], fn: (scope: Scope) => void): unknown
}

/** Use only DSH's published message and URL hooks. The panel rechecks its configured host on every jump. */
export function installReferences(ctx: ReferenceContext, t: Translate, open: Open, host: () => string) {
  ctx.inject(['uiConversation', 'slots'], scope => {
    scope.effect(() => scope.uiConversation.userText.register(rule), id + ': user text')
    scope.slots.inject('conversation.user.text.node', () => scope.slots.register({
      name: 'conversation.user.text.node', key: id, priority: 100, inject: () => ({ open }),
    }, Reference))
  })
  ctx.inject(['contextMenus'], scope => {
    scope.effect(() => scope.contextMenus.register({
      id, target: 'url', order: 90,
      resolve: ({ sessionId, url }) => {
        const data = destination(url)
        if (!sessionId || !data || data.host !== host()) return []
        return [{ id: 'inspect', label: t('openHere'), run: () => open({ sessionId, ...data }) }]
      },
    }), id + ': URL menu')
  })
}
