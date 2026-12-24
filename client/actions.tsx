import * as React from 'react'
import { Button, IconChevronLeftOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { Job, Workflow } from '../src/contracts'
import { usePages, useRead } from './data'
import { logDraft } from './handoff'
import type { PanelContext } from './panel'
import { Copy, Dialog, Link, Loading, More, Notice, retryRead, timeText, useT } from './ui'

interface Props { ctx: PanelContext; repo: string }
type RunProps = Props & { run: number; back(): void }

function Back({ back, title }: { back(): void; title: string }) {
  const t = useT()
  return <div className="bgh-inline">
    <Button size="sm" icon={<IconChevronLeftOutlineRegular size={14} />} onClick={back}>{t('back')}</Button>
    <h2 className="bgh-subhead">{title}</h2>
  </div>
}

export function Actions({ ctx, repo }: Props) {
  const t = useT()
  const [workflow, choose] = React.useState<Workflow>()
  const [run, select] = React.useState<number>()
  const flows = usePages<'workflows'>(ctx.login, { op: 'workflows', repo }, ctx.revision)
  const runs = usePages<'runs'>(ctx.login, workflow ? { op: 'runs', repo, workflow: workflow.id } : null, ctx.revision)
  if (run) return <Jobs ctx={ctx} repo={repo} run={run} back={() => select(undefined)} />
  const page = workflow ? runs : flows
  return <div className="bgh-stack">
    {workflow ? <Back title={workflow.name} back={() => choose(undefined)} /> : <h2 className="bgh-subhead">{t('workflows')}</h2>}
    <ul className="bgh-list">
      {page.items.map(item => <li key={item.id}>
        <Button className="bgh-row" onClick={() => 'branch' in item ? select(item.id) : choose(item)}>
          <span className="bgh-row-text">
            <strong dir="auto">{item.name}</strong>
            <span>{'branch' in item ? '#' + item.id + ' · ' + item.branch + ' · ' + timeText(item.date, ctx.locale) : item.path}</span>
          </span>
          <State value={item.state} />
        </Button>
      </li>)}
    </ul>
    {!page.items.length && !page.loading && !page.error && <p className="bgh-message">{t('noResults')}</p>}
    <More page={page} refresh={ctx.refresh} />
  </div>
}

function State({ value }: { value: string }) {
  const bucket = ['failure', 'timed_out'].includes(value) ? 'fail' : ['queued', 'in_progress'].includes(value) ? 'pending' : 'pass'
  return <span data-state={bucket}>{value.replaceAll('_', ' ')}</span>
}

export function Jobs({ ctx, repo, run, back }: RunProps) {
  const t = useT()
  const [selected, select] = React.useState<number>()
  const page = usePages<'jobs'>(ctx.login, { op: 'jobs', repo, run }, ctx.revision)
  return <div className="bgh-stack">
    <div className="bgh-inline">
      <Back title={'Run #' + run} back={back} />
      <Link href={'https://' + ctx.status.host + '/' + repo + '/actions/runs/' + run}>{t('viewWeb')}</Link>
    </div>
    {page.items.map(job => <article key={job.id} className="bgh-note">
      <header className="bgh-check">
        <State value={job.state} /><strong>{job.name}</strong>
        <Button size="sm" variant="outline" aria-expanded={selected === job.id}
          onClick={() => select(selected === job.id ? undefined : job.id)}>{t(selected === job.id ? 'close' : 'viewLog')}</Button>
      </header>
      {job.steps.map((step, i) => <div className="bgh-check" key={i}>
        <span className="bgh-secondary">{i + 1}</span><strong>{step.name}</strong><State value={step.state} />
      </div>)}
      {selected === job.id && <Log ctx={ctx} repo={repo} run={run} job={job} />}
    </article>)}
    {!page.items.length && !page.loading && !page.error && <p className="bgh-message">{t('noResults')}</p>}
    <More page={page} refresh={ctx.refresh} />
  </div>
}

function Log({ ctx, repo, run, job }: Props & { run: number; job: Job }) {
  const t = useT()
  const [preview, show] = React.useState(false)
  const { value, error, retry } = useRead<'log'>(ctx.login, { op: 'log', repo, job: job.id }, ctx.revision)
  if (error) return <Notice error={error} retry={retryRead(error, retry, ctx.refresh)} />
  if (!value) return <Loading />
  const draft = logDraft(t, repo, run, job, value.tail)
  return <>
    <p className="bgh-secondary">{t('logWarning')}</p>
    <pre className="bgh-preview bgh-log" tabIndex={0}>{value.truncated && '…\n'}{value.tail || t('noResults')}</pre>
    {draft && <Button size="sm" variant="outline" onClick={() => show(true)}>{t('agentCheck')}</Button>}
    {preview && draft && <Dialog title={t('sessionDraft')} close={() => show(false)}
      footer={<><Copy text={draft} label={t('copy')} />
        {ctx.workspaceId && <Button variant="primary" onClick={() => {
          if (ctx.workspaceId) ctx.start(ctx.workspaceId, draft)
        }}>{t('toSession')}</Button>}</>}>
      <p>{t('logWarning')}</p>
      {repo.toLowerCase() !== ctx.status.workspace.repo?.toLowerCase() && <p>{t(ctx.workspaceId ? 'otherWorkspace' : 'noWorkspace')}</p>}
      <pre className="bgh-preview">{draft}</pre>
    </Dialog>}
  </>
}
