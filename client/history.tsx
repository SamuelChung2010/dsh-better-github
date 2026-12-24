import * as React from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PanelContext } from './panel'
import { usePages } from './data'
import { Comparison } from './incremental'
import { Copy, Dropdown, Link, More, timeText, useT } from './ui'

export function History({ ctx, repo }: { ctx: PanelContext; repo: string }) {
  const t = useT()
  const [head, setHead] = React.useState('')
  const [base, setBase] = React.useState('')
  const [compare, toggle] = React.useState(false)
  const branches = usePages<'branches'>(ctx.login, { op: 'branches', repo }, ctx.revision)
  const choices = branches.items.map(b => ({ id: b.name, label: b.name }))
  const sha = (name: string) => branches.items.find(b => b.name === name)?.sha
  const to = sha(head)
  const from = sha(base)
  const history = usePages<'history'>(ctx.login, compare || (head && !to) ? null : { op: 'history', repo, sha: to ?? null }, ctx.revision)
  return <div className="bgh-stack">
    <div className="bgh-actions">
      {compare && <Dropdown label={t('base')} value={base} items={choices} trigger={base || t('base')} select={setBase} />}
      {compare && <span>←</span>}
      <Dropdown label={t(compare ? 'head' : 'branchHistory')} value={head} select={setHead}
        trigger={head || t(compare ? 'head' : 'defaultRef')}
        items={compare ? choices : [{ id: '', label: t('defaultRef') }, ...choices]} />
      <Button size="sm" variant="outline" onClick={() => toggle(!compare)}>{t(compare ? 'branchHistory' : 'compareBranches')}</Button>
    </div>
    <More page={branches} refresh={ctx.refresh} />
    {compare ? from && to && <>
      <code>{from.slice(0, 10)} ← {to.slice(0, 10)}</code>
      <Comparison key={from + to} ctx={ctx} repo={repo} base={from} head={to} />
    </> : <>
      {history.items.map(commit => <article className="bgh-note" key={commit.sha}>
        <strong dir="auto">{commit.title}</strong>
        <div className="bgh-meta">
          <Link href={'https://' + ctx.status.host + '/' + repo + '/commit/' + commit.sha}>{commit.sha.slice(0, 10)}</Link>
          <Copy text={commit.sha} label={t('copy')} compact />
          {commit.author && <span>@{commit.author}</span>}
          {commit.date && <time dateTime={commit.date}>{timeText(commit.date, ctx.locale)}</time>}
        </div>
      </article>)}
      {!history.loading && !history.items.length && !history.error && <p className="bgh-message">{t('noResults')}</p>}
      <More page={history} refresh={ctx.refresh} />
    </>}
  </div>
}
