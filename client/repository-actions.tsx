import * as React from 'react'
import { Button, Checkbox, IconEllipsisOutlineRegular, Input } from '@deepseek-ai/dsh-client-ui-primitives'
import type { Creation, RepoAction, RepoResult, Status } from '../src/contracts'
import { errorOf, request, useRead } from './data'
import type { Key } from './locales'
import { Copy, Dialog, Dropdown, Link, Notice, useT, type Choice } from './ui'

export interface RepositoryServices {
  renderFactorySlot?(slot: 'directory.browser', input: {
    open: boolean; busy: boolean; onPicked(path: string): void; onCancel(): void; onError(): void
  }, options: { fallback: null }): React.ReactNode
  openClone(path: string): Promise<void>
}

export const RepositoryHost = React.createContext<RepositoryServices | undefined>(undefined)
interface MenuProps {
  repo: string
  status: Status
  select(name: string): void
}

/** The import overlay has no repository management controls. Do not probe each row for star status. */
export function RepoMenu(props: MenuProps) {
  const { repo, status } = props
  const host = React.useContext(RepositoryHost)
  const t = useT()
  const [action, setAction] = React.useState<RepoAction>()
  if (!host || status.readOnly || !status.login) return null
  const can = (name: string) => status.allowedActions.includes('*') || status.allowedActions.includes('repo.' + name)
  const items: Choice<RepoAction>[] = []
  if (can('clone')) items.push({ id: 'clone', label: t('clone') })
  if (can('fork') && !repo.toLowerCase().startsWith(status.login.toLowerCase() + '/')) {
    items.push({ id: 'fork', label: t('fork') })
  }
  if (!items.length) return null
  return <>
    <Dropdown<RepoAction> className="bgh-icon" label={t('repoActions') + ' · ' + repo} items={items}
      trigger={<IconEllipsisOutlineRegular size={16} />} select={setAction} />
    {action && <ActionDialog key={repo} {...props} action={action} services={host} close={() => setAction(undefined)} />}
  </>
}

export function NewRepository({ status, select }: Omit<MenuProps, 'repo'>) {
  const services = React.useContext(RepositoryHost)
  const t = useT()
  const [open, show] = React.useState(false)
  const [name, rename] = React.useState('')
  const [description, describe] = React.useState('')
  const [privateRepo, restrict] = React.useState(true)
  const [autoInit, initialize] = React.useState(false)
  const [review, preview] = React.useState(false)
  if (!services || status.readOnly || !status.allowedActions.some(a => a === '*' || a === 'repo.create')) return null
  const valid = /^[a-zA-Z0-9_.-]{1,100}$/u.test(name) && !['.', '..'].includes(name) && !/\.git$/iu.test(name)
  const close = () => { show(false); preview(false) }
  const repo = status.login + '/' + name
  return <>
    <Button variant="primary" size="sm" onClick={() => show(true)}>{t('create')}</Button>
    {open && (review ? <ActionDialog action="create" repo={repo} status={status} services={services}
      creation={{ private: privateRepo, description, autoInit }} close={() => preview(false)}
      select={value => { close(); select(value) }} /> :
      <Dialog small title={t('create')} close={close} footer={<>
        <Button onClick={close}>{t('cancel')}</Button>
        <Button variant="primary" disabled={!valid} onClick={() => preview(true)}>{t('prepare')}</Button>
      </>}>
        <label className="bgh-field">{t('repoName')} · @{status.login}
          <Input aria-label={t('repoName')} value={name} maxLength={100} onChange={e => rename(e.currentTarget.value)} />
        </label>
        {name && !valid && <p className="bgh-error">{t('invalidName')}</p>}
        <label className="bgh-field">{t('repoDescription')}
          <Input aria-label={t('repoDescription')} value={description} maxLength={350} onChange={e => describe(e.currentTarget.value)} />
        </label>
        <Checkbox checked={privateRepo} onChange={restrict} label={t('privateRepo')} />
        {!privateRepo && <p className="bgh-error">{t('publicNotice')}</p>}
        <Checkbox checked={autoInit} onChange={initialize} label={t('initReadme')} />
      </Dialog>)}
  </>
}

const descriptions = { create: 'createHelp', clone: 'cloneHelp', fork: 'forkHelp', star: 'starHelp', unstar: 'unstarHelp' } as const
const successes = { create: 'createdRepo', clone: 'cloned', fork: 'forked', star: 'starred', unstar: 'unstarred' } as const

function ActionDialog({ repo, status, action, services, select, close, creation }: MenuProps & {
  creation?: Creation
  action: RepoAction; services: RepositoryServices; close(): void
}) {
  const t = useT()
  const login = status.login!
  const clone = action === 'clone'
  const [path, edit] = React.useState('')
  const [picking, pick] = React.useState(false)
  const [root, setRoot] = React.useState<string>()
  const [error, fail] = React.useState<Key>()
  const [busy, setBusy] = React.useState(false)
  const [done, finish] = React.useState<RepoResult>()
  const preparing = !clone || !!root
  const { value: preview, error: problem, retry } = useRead<'repoPreview'>(login,
    preparing ? { op: 'repoPreview', action, repo, root, creation } : null)
  const ticket = preview?.ticket
  const used = React.useRef<string | undefined>(undefined)
  const active = React.useRef<AbortController | undefined>(undefined)
  React.useEffect(() => () => active.current?.abort(), [])
  React.useEffect(() => () => {
    if (ticket && ticket !== used.current) void request(login, { op: 'dismiss', ticket }).catch(() => {})
  }, [ticket, login])

  async function confirm() {
    if (!preview || active.current || used.current === preview.ticket) return
    used.current = preview.ticket
    const controller = active.current = new AbortController()
    setBusy(true)
    try {
      const result = await request(login, { op: 'repoConfirm', ticket: preview.ticket }, controller.signal)
      if (controller.signal.aborted) return
      if (result.repo !== repo || result.action !== preview.action || result.target !== preview.target) fail('unknown-result')
      else if (result.action === 'create') select(result.repo)
      else finish(result)
    } catch (reason) {
      if (!controller.signal.aborted) fail(errorOf(reason))
    } finally {
      if (!controller.signal.aborted) setBusy(false)
      active.current = undefined
    }
  }

  async function openClone() {
    if (!done || busy) return
    setBusy(true)
    try { await services.openClone(done.target); close() }
    catch { fail('openFailed'); setBusy(false) }
  }

  const title = preview?.action ?? (action === 'star' ? 'manageStar' : action)
  const editing = clone && !root
  const back = () => { if (!busy) close() }
  const reset = () => { fail(undefined); setRoot(undefined) }
  const cancel = () => { active.current?.abort(); close() }
  return <>
    <Dialog small title={t(title)} close={back} footer={<>
      {done || error && !editing ? <>
        <Button onClick={back} disabled={busy}>{t('close')}</Button>
        {done?.action === 'clone' && <Button variant="primary" disabled={busy} onClick={openClone}>{t('openClone')}</Button>}
        {done?.action === 'fork' && <Button variant="primary" onClick={() => { close(); select(done.target) }}>{t('openFork')}</Button>}
      </> : <>
        {clone && root && !busy && <Button onClick={reset}>{t('changeFolder')}</Button>}
        <Button onClick={busy && clone ? cancel : back} disabled={busy && !clone}>{t('cancel')}</Button>
        {editing ? <Button variant="primary" disabled={!path.trim()} onClick={() => { fail(undefined); setRoot(path) }}>{t('prepare')}</Button>
          : preview && <Button variant="primary" disabled={busy} onClick={confirm}>{busy ? t('inProgress') : t(preview.action)}</Button>}
      </>}
    </>}>
      <div className="bgh-field">
        <span className="bgh-secondary">@{login} · {status.host}</span>
        <strong><bdi>{repo}</bdi></strong>
      </div>
      {editing && <>
        <label className="bgh-field">
          {t('parentFolder')}
          <Input aria-label={t('parentFolder')} placeholder={t('absolutePath')} value={path} maxLength={4096}
            onChange={event => { edit(event.currentTarget.value); fail(undefined) }} />
        </label>
        {services.renderFactorySlot && <div><Button variant="outline" size="sm"
          onClick={() => pick(true)}>{t('chooseFolder')}</Button></div>}
        <p className="bgh-secondary">{t('cloneHelp')}</p>
      </>}
      {problem && <Notice error={problem} retry={retry} />}
      {error && <Notice error={error} />}
      {preparing && !preview && !problem && <p role="status">{t('loading')}</p>}
      {preview && <>
        {preview.creation && <div className="bgh-field">
          <strong>{t(preview.creation.private ? 'private' : 'public')} · {t(preview.creation.autoInit ? 'initReadme' : 'emptyRepo')}</strong>
          {!preview.creation.private && <p className="bgh-error">{t('publicNotice')}</p>}
          <p><bdi>{preview.creation.description}</bdi></p>
        </div>}
        {(clone || action === 'fork') && <div className="bgh-field">
          <span className="bgh-secondary">{t(clone ? 'cloneTarget' : 'forkTarget')}</span>
          {clone ? <div className="bgh-command"><code><bdi>{preview.target}</bdi></code>
            <Copy text={preview.target} label={t('copyPath')} /></div>
            : done ? <Link href={'https://' + status.host + '/' + preview.target}>{preview.target}</Link>
              : <strong>{preview.target}</strong>}
        </div>}
        {!error && <p role="status">{t(done ? successes[done.action] : descriptions[preview.action])}</p>}
        {busy && clone && !done && <p>{t('cloneBusy')}</p>}
      </>}
    </Dialog>
    {picking && services.renderFactorySlot?.('directory.browser', {
      open: true, busy: false, onCancel: () => pick(false),
      onPicked: value => { edit(value); pick(false); fail(undefined) },
      onError: () => { pick(false); fail('pickerFailed') },
    }, { fallback: null })}
  </>
}
