import * as React from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { Commit, Target } from '../src/contracts'
import type { Source } from './handoff'
import type { PanelContext } from './panel'
import { Patch } from './patch'
import { request, usePages, useRead } from './data'
import { useThreads } from './threads'
import { Loading, More, Notice, retryRead, timeText, useT } from './ui'

interface Props { ctx: PanelContext; target: Target; head: string; handoff(source: Source): void }

export function Incremental({ ctx, target, head, handoff }: Props) {
  const t = useT()
  const { repo, number } = target
  const key = 'dsh-better-github/review/' + [ctx.status.host, ctx.login, repo, number].join('/').toLowerCase()
  const query = { op: 'baseline', repo, number } as const
  const mark = useRead<'baseline'>(ctx.login, query, ctx.revision)
  const [selected, select] = React.useState<string>()
  const [choosing, choose] = React.useState(false)
  const [busy, pending] = React.useState(false)
  const [error, fail] = React.useState(false)
  const controller = React.useRef<AbortController | null>(null)
  React.useEffect(() => () => controller.current?.abort(), [])
  const stored = React.useMemo(() => {
    if (!mark.value?.local) return mark.value?.sha
    try {
      const value = localStorage.getItem(key)
      return value && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/iu.test(value) ? value : null
    } catch { return null }
  }, [mark.value, key])
  const base = selected ?? stored
  const show = choosing || !base
  const commits = usePages<'commits'>(ctx.login, show && mark.value ? { op: 'commits', ...target } : null, ctx.revision)
  const reviews = usePages<'notes'>(ctx.login, show && mark.value ? { op: 'notes', ...target, section: 'reviews' } : null, ctx.revision)
  const mine = reviews.items.filter(note => note.author.toLowerCase() === ctx.login.toLowerCase() && note.commit)
  async function save(sha: string) {
    if (busy) return
    const abort = controller.current = new AbortController()
    pending(true)
    fail(false)
    try {
      const result = await request<'baseline'>(ctx.login, { ...query, sha }, abort.signal)
      if (abort.signal.aborted) return
      if (result.local) localStorage.setItem(key, sha)
      select(sha)
      choose(false)
    } catch { if (!abort.signal.aborted) fail(true) }
    finally { if (!abort.signal.aborted) pending(false) }
  }
  if (mark.error) return <Notice error={mark.error} retry={retryRead(mark.error, mark.retry, ctx.refresh)} />
  if (!mark.value) return <Loading />
  return <div className="bgh-stack">
    <div className="bgh-inline">
      {base && <code title={base + '...' + head}>{base.slice(0, 10)} → {head.slice(0, 10)}</code>}
      {base && <Button size="sm" variant="outline" disabled={busy} onClick={() => choose(!choosing)}>{t(choosing ? 'cancel' : 'pickBase')}</Button>}
      {base !== head && <Button size="sm" variant="outline" disabled={busy} onClick={() => save(head)}>{t('markHead')} {head.slice(0, 10)}</Button>}
    </div>
    {mark.value.local && <span className="bgh-secondary">{t('localMark')}</span>}
    {error && <Notice error="storageError" />}
    {show ? <>
      <p className="bgh-secondary">{t('noBase')}</p>
      <h2 className="bgh-subhead">{t('fromReviews')}</h2>
      {mine.map(note => <Button className="bgh-row" key={note.id} disabled={busy} onClick={() => save(note.commit!)}>
        <code>{note.commit!.slice(0, 10)}</code> {note.state} · {timeText(note.createdAt, ctx.locale)}
      </Button>)}
      {!mine.length && !reviews.loading && !reviews.error && <span className="bgh-secondary">{t('noReviews')}</span>}
      <More page={reviews} refresh={ctx.refresh} />
      <h2 className="bgh-subhead">{t('commits')}</h2>
      {commits.items.map(c => <Button key={c.sha} className="bgh-row" disabled={busy} onClick={() => save(c.sha)}>
        <code>{c.sha.slice(0, 10)}</code><span className="bgh-row-text">{c.title}</span>
      </Button>)}
      <More page={commits} refresh={ctx.refresh} />
    </> : base === head ? <p className="bgh-message">{t('identical')}</p> :
      <Comparison key={base + head} ctx={ctx} repo={repo} base={base} head={head} review={{ target, handoff }} />}
  </div>
}

export function Comparison({ ctx, repo, base, head, review }: {
  ctx: PanelContext; repo: string; base: string; head: string; review?: Pick<Props, 'target' | 'handoff'>
}) {
  const t = useT()
  const [past, set] = React.useState<{ items: Commit[]; page: number }>()
  const query = { op: 'compare', repo, base, head } as const
  const first = useRead<'compare'>(ctx.login, { ...query, page: 1 }, ctx.revision)
  const next = useRead<'compare'>(ctx.login, past ? { ...query, page: past.page } : null, ctx.revision)
  const data = first.value
  const threads = useThreads(ctx, review?.target ?? { repo, number: 0, kind: 'pr' }, !!review && data?.status === 'ahead')
  if (first.error) return <Notice error={first.error === 'not-found' ? 'invalidBase' : first.error}
    retry={retryRead(first.error, first.retry, ctx.refresh)} />
  if (!data) return <Loading />
  if (data.status === 'identical') return <p className="bgh-message">{t('identical')}</p>
  if (review && data.status !== 'ahead') return <p className="bgh-message">{t('rewritten')}</p>
  if (data.status === 'behind') return <p className="bgh-message">{t('behindRef')}</p>
  const items = past ? past.items.concat(next.value?.items ?? []) : data.items
  const paths = new Set(data.files.flatMap(f => [f.path, f.previous]))
  const related = threads.items.filter(r => !r.resolved && paths.has(r.path))
  const page = past?.page ?? 1
  return <>
    {review && <div className="bgh-inline">
      <Button size="sm" variant="outline" disabled={threads.loading} onClick={() => review.handoff({ base, commits: items, files: data.files, threads: related })}>{t('agentDelta')}</Button>
      <span className="bgh-secondary">{t('unresolved')} · {related.length} · {t('loadedOnly')}</span>
    </div>}
    {review && <More page={threads} refresh={ctx.refresh} />}
    {data.status === 'diverged' && <p className="bgh-secondary">{t('diverged')}</p>}
    {data.incomplete && <p className="bgh-secondary">{t('partialDiff')}</p>}
    <h2 className="bgh-subhead">{t('commits')} · {items.length}/{data.total}</h2>
    {items.map(c => <div key={c.sha} className="bgh-actions"><code>{c.sha.slice(0, 10)}</code> {c.title}</div>)}
    <More refresh={ctx.refresh} page={{ loading: !!past && !next.value && !next.error, error: next.error, retry: next.retry,
      more: items.length < data.total && page < 1000, load: () => set({ items, page: page + 1 }) }} />
    <h2 className="bgh-subhead">{t('files')} · {data.files.length}</h2>
    {data.files.map((file, index) => <Patch key={file.path} file={file} first={!index} />)}
  </>
}
