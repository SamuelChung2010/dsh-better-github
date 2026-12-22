import * as React from 'react'
import {
  Button, Checkbox, Input, SegmentedControl, IconCloseOutlineRegular,
  IconPlusOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { Detail, Target, Mutation, ReviewEvent, MergeMethod, Written, Preview } from '../src/contracts'
import type { PanelContext } from './panel'
import { ReadCache, usePages, useRead, errorOf, request } from './data'
import { Copy, Dialog, Dropdown, Markdown, More, Notice, Search, useT } from './ui'
import type { Key } from './locales'

export type EditorMode = { type: 'newIssue' | 'newPull' } |
  { type: 'comment' | 'edit' | 'review' | 'merge' | 'state'; item: Detail; target: Target }

interface Fields {
  title: string
  body: string
  head: string
  base: string
  draft: boolean
  labels: string[]
  assignees: string[]
  event: ReviewEvent
  method: MergeMethod
}

function startFields(ctx: PanelContext, repo: string, mode: EditorMode): Fields {
  const current = mode.type === 'edit' ? mode.item : undefined
  const local = ctx.status.workspace
  return {
    title: current?.title ?? '', body: current?.body ?? '',
    labels: current?.labels ?? [], assignees: current?.assignees ?? [],
    head: mode.type === 'newPull' && repo === local.repo ? local.branch ?? '' : '',
    base: '', draft: false, event: 'COMMENT', method: 'squash',
  }
}

function differs(a: string[], b: string[]): boolean {
  return a.length !== b.length || a.some(x => !b.includes(x))
}

function operation(repo: string, mode: EditorMode, fields: Fields): Mutation | undefined {
  const { body, draft, labels, assignees, event, method } = fields
  const title = fields.title.trim(), head = fields.head.trim(), base = fields.base.trim()
  if (mode.type === 'newIssue') {
    return title ? { type: 'newIssue', repo, title, body, labels: labels.length ? labels : undefined, assignees: assignees.length ? assignees : undefined } : undefined
  }
  if (mode.type === 'newPull') {
    return title && head && base && head !== base ? { type: 'newPull', repo, title, body, head, base, draft } : undefined
  }
  if (!('target' in mode)) return
  const { item, target } = mode
  const { updatedAt, pull } = item
  switch (mode.type) {
    case 'edit': {
      if (!title) return
      const change: Mutation = { type: 'edit', ...target, updatedAt }
      if (title !== item.title.trim()) change.title = title
      if (body !== item.body) change.body = body
      if (target.kind === 'issue' && differs(labels, item.labels)) change.labels = labels
      if (target.kind === 'issue' && differs(assignees, item.assignees)) change.assignees = assignees
      if ([change.body, change.title, change.assignees, change.labels].some(v => v !== undefined)) return change
      return
    }
    case 'state':
      return { type: 'state', ...target, updatedAt, state: item.state === 'closed' ? 'open' : 'closed' }
    case 'comment':
      return body.trim() ? { type: 'comment', ...target, body } : undefined
    case 'review':
      return pull && (event === 'APPROVE' || body.trim())
        ? { type: 'review', ...target, kind: 'pr', event, body, sha: pull.sha, base: pull.base } : undefined
    case 'merge':
      return pull ? { type: 'merge', ...target, kind: 'pr', method, sha: pull.sha, base: pull.base } : undefined
  }
}

function modeTitle(mode: EditorMode): Key {
  switch (mode.type) {
    case 'state': return mode.item.state === 'closed' ? 'reopen' : mode.target.kind === 'pr' ? 'closePull' : 'closeIssue'
    case 'review': return 'submitReview'
    case 'edit': return mode.target.kind === 'pr' ? 'editPull' : 'editIssue'
    default: return mode.type
  }
}

function Metadata({ login, repo, kind, selected, update }: {
  login: string; repo: string; kind: 'labels' | 'assignees'; selected: string[]; update(value: string[]): void
}) {
  const t = useT()
  const [choosing, show] = React.useState(false)
  const [filter, search] = React.useState('')
  const page = usePages<'labels' | 'assignees'>(login, choosing ? { op: kind, repo } : null)
  if (selected.some(name => name.includes('[REDACTED]'))) return <span className="bgh-quiet">{t(kind)} · {t('cut')}</span>
  const remove = (name: string) => update(selected.filter(item => item !== name))
  const visible = page.items.filter(name => name.toLowerCase().includes(filter.trim().toLowerCase()))
  return <div className="bgh-assign">
    <span>{t(kind)}</span>
    {selected.map(name => <Button key={name} size="sm" className="bgh-choice" onClick={() => remove(name)}
      aria-label={t('remove') + ' ' + name}>{name}<IconCloseOutlineRegular size={12} /></Button>)}
    <Button size="sm" variant="outline" icon={<IconPlusOutlineRegular size={13} />} onClick={() => show(!choosing)}
      aria-label={[t('add'), t(kind)].join(' ')} aria-expanded={choosing}>{t('add')}</Button>
    {choosing && <div className="bgh-options">
      <Search label={t(kind)} value={filter} change={search} />
      <div className="bgh-checks">
        {visible.map(name => <Checkbox key={name} label={name} checked={selected.includes(name)}
          disabled={kind === 'assignees' && selected.length >= 10 && !selected.includes(name)}
          onChange={on => on ? update([...selected, name]) : remove(name)} />)}
      </div>
      {!visible.length && !page.error && !page.loading && <span className="bgh-secondary">{t('noResults')}</span>}
      <More page={page} />
    </div>}
  </div>
}

function Composer({ body, disabled, onChange }: { body: string; disabled: boolean; onChange(body: string): void }) {
  const t = useT()
  const id = React.useId()
  const [view, select] = React.useState<'write' | 'preview'>(disabled ? 'preview' : 'write')
  return <section className="bgh-field">
    <div className="bgh-inline">
      <SegmentedControl<'write' | 'preview'> id={id} value={view} label={t('body')} onChange={select} options={[
        { value: 'write', label: t('write') }, { value: 'preview', label: t('preview') },
      ]} />
      <span className="bgh-quiet">{t('md')}</span>
    </div>
    {view === 'preview' ? <div className="bgh-editor-preview">
      {body ? <Markdown text={body} /> : <span className="bgh-secondary">{t('noBody')}</span>}
    </div> : <textarea className="bgh-textarea" data-modal-autofocus="" aria-label={t('body')} disabled={disabled}
      rows={7} value={body} onChange={event => onChange(event.currentTarget.value)} maxLength={65536} />}
    {disabled && <span className="bgh-quiet">{t('cut')}</span>}
  </section>
}

/** The preview uses server-returned data only, displaying Markdown source including hidden comments. */
function Summary({ preview, ready }: { preview: Preview; ready: boolean }) {
  const t = useT()
  const m = preview.mutation
  const summary = React.useRef<HTMLDivElement>(null)
  React.useLayoutEffect(() => {
    const target = summary.current
    if (ready && document.activeElement !== document.body) return
    const scroll = target?.closest('.bgh-scroll')
    if (scroll && !ready) scroll.scrollTop = 0
    target?.focus({ preventScroll: true })
  }, [ready])
  return <>
    <div className="bgh-summary" ref={summary} role="group" aria-label={t('prepare')} tabIndex={-1}>
      <span>{t('account')}</span><strong>@{preview.login} · {preview.host}</strong>
      <span>{t('repo')}</span><strong>{m.repo}{'number' in m && ' #' + m.number}</strong>
      {preview.title && <><span>{t(m.type === 'edit' && m.title ? 'previousTitle' : 'title')}</span><span dir="auto">{preview.title}</span></>}
      {'title' in m && m.title !== undefined && <><span>{t('title')}</span><strong dir="auto">{m.title}</strong></>}
      {preview.head && <><span>{t('head')}</span><code>{preview.head}</code></>}
      {'head' in m && <><span>{t('head')}</span><code>{m.head}</code></>}
      {'base' in m && <><span>{t('base')}</span><code>{m.base}</code></>}
      {'draft' in m && m.draft && <><span>{t('status')}</span><strong>{t('draft')}</strong></>}
      {'state' in m && <><span>{t('status')}</span><strong>{t(m.state)}</strong></>}
      {'event' in m && <><span>{t('reviewEvent')}</span><strong>{t(m.event)}</strong></>}
      {'method' in m && <><span>{t('mergeMethod')}</span><strong>{t(m.method)}</strong></>}
      {'sha' in m && <><span>{t('revision')}</span><code>{m.sha}</code></>}
      {'labels' in m && m.labels && <><span>{t('labels')}</span><span>{m.labels.join(', ') || t('removed')}</span></>}
      {'assignees' in m && m.assignees && <><span>{t('assignees')}</span><span>{m.assignees.join(', ') || t('removed')}</span></>}
    </div>
    {'body' in m && m.body !== undefined && (m.body || m.type === 'edit') &&
      <pre className="bgh-preview">{m.body || t('removed')}</pre>}
    {m.type === 'merge' && preview.mergeStatus !== 'clean' &&
      <Notice error={preview.mergeStatus === 'unstable' ? 'unstable' : 'mergeUnknown'} />}
    <p className="bgh-secondary">{t(m.type === 'merge' ? 'confirmMerge' : 'confirmNotice')}</p>
  </>
}

export function Editor({ ctx, repo, mode, close, success }: {
  ctx: PanelContext; repo: string; mode: EditorMode; close(): void; success(value: Written): void
}) {
  const t = useT()
  const [initial] = React.useState(() => startFields(ctx, repo, mode))
  const [fields, set] = React.useState(initial)
  const [preview, setPreview] = React.useState<Preview>()
  const [error, fail] = React.useState<Key>()
  const [busy, lock] = React.useState(false)
  const [baseTouched, touchBase] = React.useState(false)
  const [ready, allowConfirmation] = React.useState(false)
  const [discard, ask] = React.useState(false)
  const pending = React.useRef<AbortController | null>(null)
  const original = mode.type === 'edit' ? mode.item : undefined
  const heading = modeTitle(mode)
  const type = mode.type
  const needsTitle = type === 'newIssue' || type === 'newPull' || type === 'edit'
  const metadata = type === 'newIssue' || (type === 'edit' && mode.target.kind === 'issue')
  const reads = React.useContext(ReadCache)
  const repoInfo = useRead<'repository'>(ctx.login, type === 'newPull' ? { op: 'repository', repo } : null)
  const base = baseTouched ? fields.base : repoInfo.value?.defaultBranch ?? ''
  const draft = { ...fields, base }
  const needsCheck = error === 'unknown-result' || error === 'account-changed' || error === 'not-connected'
    || (error === 'stale' && 'target' in mode)
  const update = (change: Partial<Fields>) => {
    if (busy) return
    if ('base' in change) touchBase(true)
    set(previous => ({ ...previous, ...change }))
    if (!needsCheck) fail(undefined)
  }
  const mutation = operation(repo, mode, draft)
  const changed = JSON.stringify(fields) !== JSON.stringify(initial)
  const ticket = React.useRef<string | undefined>(undefined)
  function revoke() {
    if (ticket.current) {
      void request(ctx.login, { op: 'dismiss', ticket: ticket.current }).catch(() => {})
      ticket.current = undefined
    }
  }
  React.useEffect(() => () => {
    pending.current?.abort()
    revoke()
  }, [])

  // A rapid double-click or a held Enter must not turn a preview into a write.
  React.useEffect(() => {
    if (!preview) return
    const timer = setTimeout(() => allowConfirmation(true), 550)
    return () => clearTimeout(timer)
  }, [preview])

  function finish() {
    close()
    if (needsCheck) ctx.refresh()
  }

  function back() {
    if (busy) return
    if (discard) { ask(false); return }
    if (preview) {
      revoke()
      setPreview(undefined)
      return
    }
    if (changed) ask(true)
    else finish()
  }

  async function submit() {
    if (!mutation || pending.current || (preview && !ready) || needsCheck) return
    const controller = new AbortController()
    pending.current = controller
    lock(true)
    fail(undefined)
    try {
      if (preview) {
        ticket.current = undefined
        reads?.clear() // The write may commit even if confirmation is interrupted.
        const result = await request(ctx.login, { op: 'confirm', ticket: preview.ticket }, controller.signal)
        if (!controller.signal.aborted) success(result)
      } else {
        const next = await request(ctx.login, { op: 'preview', mutation }, controller.signal)
        if (!controller.signal.aborted) {
          ticket.current = next.ticket
          allowConfirmation(false)
          setPreview(next)
        }
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        setPreview(undefined)
        fail(errorOf(error))
      }
    } finally {
      pending.current = null
      lock(false)
    }
  }

  const draftText = needsCheck ? [
    needsTitle ? fields.title : '',
    type === 'newPull' ? fields.head + ' → ' + base : '',
    metadata && differs(fields.labels, initial.labels) ? t('labels') + ' · ' + (fields.labels.join(', ') || t('removed')) : '',
    metadata && differs(fields.assignees, initial.assignees) ? t('assignees') + ' · ' + (fields.assignees.join(', ') || t('removed')) : '',
    fields.body,
  ].filter(Boolean).join('\n\n') : ''

  if (discard) return <Dialog small warning title={t('discard')} close={back} footer={<>
    <Button onClick={back}>{t('continueEditing')}</Button>
    <Button variant="outline" onClick={finish}>{t('discard')}</Button>
  </>}><p>{t('discardHelp')}</p></Dialog>

  return <Dialog title={t(heading)} close={() => { if (!preview || ready) back() }} warning={!!preview && (type === 'merge' || type === 'state')}
    footer={needsCheck ? <>
      {draftText && <Copy text={draftText} label={t('copyDraft')} />}
      <Button variant="outline" onClick={back}>{t('checkLatest')}</Button>
    </> : <>
      <Button disabled={busy} onClick={back}>{t(preview ? 'back' : 'cancel')}</Button>
      <Button key={preview ? 'confirm' : 'prepare'} variant="primary"
        disabled={!mutation || busy || (!!preview && !ready)}
        onClick={event => { if (event.detail <= 1) void submit() }}>
        {busy ? t(preview ? 'working' : 'loading') : t(preview ? 'confirm' : 'prepare')}
      </Button>
    </>}>
    {preview ? <Summary preview={preview} ready={ready} /> : <div className="bgh-form" inert={busy} aria-busy={busy}>
      <span className="bgh-secondary">{repo}{'target' in mode && ' #' + mode.target.number} · @{ctx.login}</span>
      {type === 'newPull' && <>
        <div className="bgh-branches">
          <label>{t('head')}<Input aria-label={t('head')} value={fields.head} onChange={event => update({ head: event.currentTarget.value })} /></label>
          <label>{t('base')}<Input aria-label={t('base')} value={base} onChange={event => update({ base: event.currentTarget.value })} /></label>
        </div>
        {repoInfo.error && <Notice error={repoInfo.error} retry={repoInfo.retry} />}
      </>}
      {needsTitle && <Input aria-label={t('title')} data-modal-autofocus="" placeholder={t('title')}
        value={fields.title} maxLength={256} disabled={original?.title.includes('[REDACTED]')}
        onChange={event => update({ title: event.currentTarget.value })} />}
      {type === 'state' && <strong>{mode.item.title}</strong>}
      {type === 'review' && <div className="bgh-inline">{t('reviewEvent')}
        <Dropdown label={t('reviewEvent')} value={fields.event} select={event => update({ event })}
          items={(['COMMENT', 'APPROVE', 'REQUEST_CHANGES'] as const).map(id => ({ id, label: t(id),
            disabled: id !== 'COMMENT' && ctx.login.toLowerCase() === mode.item.author.toLowerCase() }))} /></div>}
      {type === 'merge' && <>
        <strong>{mode.item.title}</strong>
        <code>{mode.item.pull?.head} → {mode.item.pull?.base}</code>
        <div className="bgh-inline">{t('mergeMethod')}
          <Dropdown label={t('mergeMethod')} value={fields.method} select={method => update({ method })}
            items={(['merge', 'squash', 'rebase'] as const).map(id => ({ id, label: t(id) }))} />
        </div>
      </>}
      {type !== 'state' && type !== 'merge' &&
        <Composer body={fields.body} disabled={!!original?.truncated} onChange={body => update({ body })} />}
      {metadata && (['labels', 'assignees'] as const).map(kind => <Metadata key={kind} kind={kind}
        login={ctx.login} repo={repo} selected={fields[kind]} update={values => update({ [kind]: values })} />)}
      {type === 'newPull' && <Checkbox checked={fields.draft} onChange={draft => update({ draft })} label={t('asDraft')} />}
    </div>}
    {error && <Notice error={error} />}
  </Dialog>
}
