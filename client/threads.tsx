import * as React from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { Target, Thread } from '../src/contracts'
import type { PanelContext } from './panel'
import type { Source } from './handoff'
import { useRead } from './data'
import { Dropdown, Markdown, More, useT } from './ui'

export function useThreads(ctx: PanelContext, target: Target, enabled = true) {
  const key = JSON.stringify([ctx.login, target, ctx.revision])
  const [past, set] = React.useState<{ key: string; items: Thread[]; cursors: string[] }>()
  if (past && past.key !== key) set(undefined)
  const cursors = past?.cursors ?? []
  const cursor = cursors.at(-1) ?? null
  const { value, retry, error } = useRead<'threads'>(ctx.login, enabled ? { op: 'threads', ...target, cursor } : null, ctx.revision)
  const items = Array.from(new Map([...(past?.items ?? []), ...(value?.items ?? [])].map(row => [row.id, row])).values())
  const next = value?.next
  const incomplete = !!next && (cursors.length >= 99 || cursors.includes(next))
  return {
    items, retry, error, loading: enabled && !error && !value, more: !!next && !incomplete, incomplete,
    load() { if (next && !incomplete) set({ key, items, cursors: [...cursors, next] }) },
  }
}

export function Threads({ ctx, target, handoff }: { ctx: PanelContext; target: Target; handoff(s: Source): void }) {
  const t = useT()
  const page = useThreads(ctx, target)
  const filters = ['all', 'unresolved', 'resolved', 'outdated'] as const
  const [filter, select] = React.useState<typeof filters[number]>('all')
  const rows = page.items.filter(item => filter === 'all' || (filter === 'outdated' ? item.outdated : item.resolved === (filter === 'resolved')))
  return <div className="bgh-stack">
    <div className="bgh-inline">
      <Dropdown<typeof filters[number]> label={t('filter')} value={filter} select={select} items={filters.map(id => ({ id, label: t(id) }))} />
      <span className="bgh-secondary">{t('loadedOnly')} · {rows.length}/{page.items.length}</span>
    </div>
    {rows.map(thread => <article key={thread.id} className="bgh-note">
      <header className="bgh-meta">
        <strong>{t(thread.resolved ? 'resolved' : 'unresolved')}</strong>
        {thread.outdated && <span>{t('outdated')}</span>}
        <Button size="sm" onClick={() => handoff({ thread })}>{t('agentReview')}</Button>
      </header>
      <code>{thread.path}{thread.line && '#' + thread.line}</code>
      {thread.patch && <pre className="bgh-preview">{thread.patch}</pre>}
      {thread.comments.map((comment, index) => <div key={index}>
        <strong>@{comment.author || '—'}</strong>
        <Markdown text={comment.body} />
      </div>)}
      {thread.truncated && <p className="bgh-secondary">{t('cut')}</p>}
    </article>)}
    {!rows.length && !page.loading && !page.error && <p className="bgh-message">{t('noResults')}</p>}
    <More page={page} refresh={ctx.refresh} />
  </div>
}
