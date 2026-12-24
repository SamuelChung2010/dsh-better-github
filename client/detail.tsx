import * as React from 'react'
import {
  Button, IconChevronRightOutlineRegular, IconContextInjectionOutlineRegular, IconEllipsisOutlineRegular,
  IconNewChatOutlineRegular, IconRightUpOutlineRegular, Tooltip, Tag,
} from '@deepseek-ai/dsh-client-ui-primitives'
import { MAX_PANEL_PAGES, NOTES_PER_PAGE } from '../src/contracts'
import type { Target, Change } from '../src/contracts'
import type { PanelContext } from './panel'
import { usePages, useRead } from './data'
import { Copy, Dialog, Dropdown, IconButton, Loading, Markdown, More, Notice, retryRead, timeText, useT } from './ui'
import { Jobs } from './actions'
import { runId, makeDraft, objectUrl, type Source } from './handoff'

import { Incremental } from './incremental'
import { Threads } from './threads'

type Tab = 'incremental' | 'threads' | 'comments' | 'reviews' | 'inline' | 'files' | 'checks'
export type Section = Tab | 'latest'
interface Props { ctx: PanelContext; target: Target }

export function DetailPage({ ctx, target, back, section: view, change }: Props & {
  back(): void; section: Section; change(section: Section): void
}) {
  const t = useT()
  const detail = useRead<'detail'>(ctx.login, { op: 'detail', ...target }, ctx.revision)
  const [draft, prepare] = React.useState<string>()
  const panel = React.useRef<HTMLElement>(null)
  const item = detail.value
  const section = view === 'latest' ? 'comments' : view
  const last = Math.ceil((item?.comments ?? 0) / NOTES_PER_PAGE)
  const canJump = last > 1 && last <= MAX_PANEL_PAGES
  const latest = view === 'latest'
  const notes = usePages<'notes'>(ctx.login, !item || section === 'incremental' || section === 'threads' || section === 'files' || section === 'checks' || (section === 'comments' && !item.comments)
    ? null : { op: 'notes', ...target, section }, ctx.revision, canJump && latest ? last : 1)
  const url = objectUrl(ctx.status.host, target)
  const { kind } = target
  const pr = kind === 'pr'
  const canEdit = ctx.can(pr ? 'pr.update' : 'issue.update')
  const canComment = ctx.can(pr ? 'pr.comment' : 'issue.update')
  const canMerge = pr && ctx.can('pr.merge') && item?.state === 'open' && !item.draft
  const canReview = pr && ctx.can('pr.review') && item?.state === 'open'
  const sections: Tab[] = ['comments', 'reviews', 'inline', 'threads', 'incremental', 'files', 'checks']

  React.useEffect(() => { panel.current?.focus({ preventScroll: true }) }, [!!item])
  if (detail.error) return <Notice error={detail.error} retry={retryRead(detail.error, detail.retry, ctx.refresh)} />
  if (!item) return <Loading main />
  const handoff = (source: Source) => {
    const draft = makeDraft(t, ctx.status.host, target, item, source)
    if (ctx.workspaceId && target.repo.toLowerCase() === ctx.status.workspace.repo?.toLowerCase()) ctx.start(ctx.workspaceId, draft)
    else prepare(draft)
  }
  const status = item.pull?.mergeStatus
  const readiness = !pr || item.state !== 'open' || item.draft ? undefined
    : item.pull?.mergeable === false || status === 'dirty' ? 'conflict'
    : status === 'blocked' || status === 'behind' || status === 'unstable' ? status
    : status === 'clean' || status === 'has_hooks' ? undefined : 'mergeUnknown'
  const description = <>
    {item.body ? <Markdown text={item.body} /> : <p className="bgh-secondary">{t('noBody')}</p>}
    {item.truncated && <div role="status" className="bgh-secondary">{t('cut')}</div>}
    <div className="bgh-rule" />
  </>
  const editable = canEdit && item.state !== 'merged'
  const toggle = item.state === 'closed' ? 'reopen' : pr ? 'closePull' : 'closeIssue'
  const newSession = <Tooltip label={t(ctx.workspaceId ? 'agentTip' : 'noWorkspace')} portal side="bottom" delayMs={400}>
    <Button variant="primary" size="sm" className="bgh-action" icon={<IconNewChatOutlineRegular size={14} />}
      onClick={() => handoff({ description: true, comments: section === 'comments' ? notes.items : undefined })}>{t('agent')}</Button>
  </Tooltip>

  return <article className="bgh-detail" ref={panel} tabIndex={-1}
    onKeyDown={event => {
      if (event.key === 'Escape' && !event.defaultPrevented && event.target === event.currentTarget) back()
    }}>
    <div className="bgh-detail-top">
      <h1 dir="auto">{item.title}</h1>
      <div className="bgh-actions">
        <Copy text={url} label={t('copyLink')} compact />
        <Tooltip label={t('viewWeb')} portal side="bottom" delayMs={400}>
          <a className="bgh-external" aria-label={t('viewWeb')} href={url} target="_blank" rel="noopener noreferrer"><IconRightUpOutlineRegular size={16} /></a>
        </Tooltip>
        {newSession}
        {editable && <Dropdown label={t('other')} className="bgh-icon" trigger={<IconEllipsisOutlineRegular size={16} />}
          items={[
            { id: 'edit', label: t('edit') },
            { id: 'state', label: t(toggle), danger: item.state === 'open' },
          ] as const}
          select={type => ctx.edit({ type, item, target })} />}
      </div>
    </div>
    <div className="bgh-meta">
      <strong data-state={item.draft ? 'draft' : item.state}>{t(item.draft ? 'draft' : item.state)}</strong>
      {item.author && <span>@{item.author}</span>}
      <time dateTime={item.createdAt}>{timeText(item.createdAt, ctx.locale)}</time>
      {item.assignees.length > 0 && <span>{t('assignees')} · {item.assignees.map(name => '@' + name).join(', ')}</span>}
      {item.labels.length > 0 && <span className="bgh-tags">{item.labels.map(label => <Tag key={label} tone="neutral"><bdi>{label}</bdi></Tag>)}</span>}
    </div>
    {item.pull && <div className="bgh-pull">
      <code>{item.pull.head}</code> → <code>{item.pull.base}</code>
      <Totals change={item.pull} />
      {readiness && <span className={readiness === 'conflict' ? 'bgh-error' : 'bgh-secondary'}>{t(readiness)}</span>}
      <div className="bgh-actions">
        {canReview && <Button variant="outline" size="sm" onClick={() => ctx.edit({ type: 'review', target, item })}>{t('submitReview')}</Button>}
        {canMerge && <Button variant="outline" size="sm" disabled={readiness === 'conflict' || readiness === 'blocked' || readiness === 'behind'}
          onClick={() => ctx.edit({ type: 'merge', target, item })}>{t('mergePull')}</Button>}
      </div>
    </div>}
    {!pr && description}
    <div className="bgh-filters">
      {pr ? <div className="bgh-tabs" role="group" aria-label={t('discussion')}>
        {sections.map(tab => <Button size="sm" key={tab} className="bgh-tab" aria-pressed={section === tab}
          onClick={() => change(tab)}>{t(tab === 'comments' ? 'discussion' : tab)}
          {tab === 'comments' && !!item.comments && <span>{item.comments}</span>}
          {tab === 'files' && item.pull && <span>{item.pull.files}</span>}
        </Button>)}
      </div> : <h2 className="bgh-subhead">{t('discussion')}{!!item.comments && <span> {item.comments}</span>}</h2>}
      {section === 'comments' && (canComment || canJump) && <div className="bgh-actions">
        {canJump && <Button size="sm" onClick={() => change(latest ? 'comments' : 'latest')}>
          {t(latest ? 'firstComments' : 'lastComments')}
        </Button>}
        {canComment && <Button variant="outline" size="sm" onClick={() => ctx.edit({ type: 'comment', target, item })}>{t('addComment')}</Button>}
      </div>}
    </div>
    {pr && section === 'comments' && description}
    {section === 'incremental' ? item.pull && <Incremental ctx={ctx} target={target} head={item.pull.sha} handoff={handoff} /> :
      section === 'threads' ? <Threads ctx={ctx} target={target} handoff={handoff} /> :
      section === 'files' ? <Files ctx={ctx} target={target} /> :
      section === 'checks' ? <Checks ctx={ctx} target={target} handoff={handoff} /> :
        <Notes ctx={ctx} page={notes} section={section} handoff={handoff} latest={latest} />}
    {draft && <Dialog title={t('sessionDraft')} close={() => prepare(undefined)}
      footer={<><Button onClick={() => prepare(undefined)}>{t('cancel')}</Button>
        <Copy text={draft} label={t('copy')} />
        {ctx.workspaceId && <Button variant="primary" onClick={() => {
          if (ctx.workspaceId) ctx.start(ctx.workspaceId, draft)
        }}>{t('toSession')}</Button>}</>}>
      <p>{t(ctx.workspaceId ? 'otherWorkspace' : 'noWorkspace')}</p>
      <pre className="bgh-preview">{draft}</pre>
    </Dialog>}
  </article>
}

function Notes({ ctx, page, section, handoff, latest }: {
  ctx: PanelContext; page: ReturnType<typeof usePages<'notes'>>
  section: 'comments' | 'reviews' | 'inline'; handoff(s: Source): void; latest: boolean
}) {
  const t = useT()
  const tail = React.useRef<HTMLElement>(null)
  React.useEffect(() => {
    if (latest && page.items.length) tail.current?.scrollIntoView?.({ block: 'nearest' })
  }, [latest, !!page.items.length])
  const states = ['APPROVED', 'CHANGES_REQUESTED', 'COMMENTED', 'PENDING', 'DISMISSED'] as const
  function reviewState(state: string) {
    const known = states.find(value => value === state)
    return known ? t(known) : state.replaceAll('_', ' ')
  }
  return <div>
    {page.items.map((note, index) => <article key={note.id} className="bgh-note" ref={index + 1 === page.items.length ? tail : undefined}>
      <header className="bgh-meta">
        <strong>@{note.author || '—'}</strong>
        {note.state && <span>{reviewState(note.state)}</span>}
        {note.createdAt && <time dateTime={note.createdAt}>{timeText(note.createdAt, ctx.locale)}</time>}
        {note.body && <IconButton label={[t(section === 'comments' ? 'agentComment' : 'agentReview'), note.author && '@' + note.author,
          note.path, note.line].filter(Boolean).join(' · ')} onClick={() => handoff({ note })}>
          <IconContextInjectionOutlineRegular size={16} />
        </IconButton>}
      </header>
      {note.path && <code>{note.path}{note.line ? '#' + note.line : ''}</code>}
      {note.body && <Markdown text={note.body} />}
      {note.truncated && <p className="bgh-secondary">{t('cut')}</p>}
    </article>)}
    {!page.items.length && !page.loading && !page.error && <p className="bgh-message">{t(section === 'reviews' ? 'noReviews' : 'noComments')}</p>}
    <More page={page} refresh={ctx.refresh} />
  </div>
}

function Totals({ change }: { change: Pick<Change, 'additions' | 'deletions'> }) {
  return <span className="bgh-totals"><span>+{change.additions}</span> <span>−{change.deletions}</span></span>
}

/** GitHub supplies unified patches, not full old/new files. Preserve the original hunk coordinates. */
export function Patch({ file, first }: { file: Change; first: boolean }) {
  const t = useT()
  const [expanded, setExpanded] = React.useState(first)
  return <details className="bgh-diff" open={expanded} onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary><IconChevronRightOutlineRegular size={14} />
      <code>{file.previous && file.previous + ' → '}{file.path}</code><Totals change={file} />
    </summary>
    {expanded && (file.patch ? <pre tabIndex={0} aria-label={file.path}>
      {file.patch.split('\n').map((line, i) => <span key={i} data-patch={line[0]}>{line}{'\n'}</span>)}
    </pre> : <p className="bgh-message">{t('diffMissing')}</p>)}
    {file.truncated && <p className="bgh-message">{t('cut')}</p>}
  </details>
}

function Files({ ctx, target }: Props) {
  const t = useT()
  const page = usePages<'files'>(ctx.login, { op: 'files', ...target }, ctx.revision)
  return <div className="bgh-stack">
    {page.items.map((file, index) => <Patch key={file.path} first={!index} file={file} />)}
    {!page.items.length && !page.loading && !page.error && <p className="bgh-message">{t('noFiles')}</p>}
    <More page={page} refresh={ctx.refresh} />
  </div>
}

function Checks({ ctx, target, handoff }: Props & { handoff(s: Source): void }) {
  const t = useT()
  const [run, select] = React.useState<number>()
  const { value, error, retry } = useRead<'checks'>(ctx.login, { op: 'checks', ...target }, ctx.revision)
  if (error) return <Notice error={error} retry={retryRead(error, retry, ctx.refresh)} />
  if (!value) return <Loading />
  if (run) return <Jobs ctx={ctx} repo={target.repo} run={run} back={() => select(undefined)} />
  if (!value.length) return <p className="bgh-message">{t('noChecks')}</p>
  return <div className="bgh-stack">
    {value.some(x => x.bucket === 'fail') &&
      <div><Button size="sm" variant="outline" icon={<IconContextInjectionOutlineRegular size={15} />}
        onClick={() => handoff({ checks: value })}>{t('agentCheck')}</Button></div>}
    {value.map((check, index) => <div key={index} className="bgh-check">
      <span data-state={check.bucket}>{t(check.bucket === 'cancel' ? 'cancelCheck' : check.bucket)}</span>
      <strong>{[check.workflow, check.name].filter(Boolean).join(' / ')}</strong>
      {check.bucket === 'fail' && runId(ctx.status.host, target.repo, check.link) &&
        <Button size="sm" onClick={() => select(Number(runId(ctx.status.host, target.repo, check.link)!.slice(6)))}>{t('viewRun')}</Button>}
      {check.link && <CheckLink href={check.link} name={check.name} host={ctx.status.host} />}
    </div>)}
  </div>
}

function CheckLink({ href, name, host }: { href: string; name: string; host: string }) {
  const t = useT()
  const destination = new URL(href).host
  const label = [t('openCheck'), name, destination].join(' · ')
  return <Tooltip label={label} portal side="bottom" delayMs={400}>
    <a className="bgh-link" href={href} target="_blank" rel="noopener noreferrer" aria-label={label}>
      {destination !== host && <bdi>{destination}</bdi>}<IconRightUpOutlineRegular size={16} />
    </a>
  </Tooltip>
}
