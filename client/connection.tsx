import * as React from 'react'
import { Button, IconCheckOutlineRegular, IconFolderCloseRegular, IconRefreshOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { Status } from '../src/contracts'
import { useRead, request, useSearchTerm, usePages } from './data'
import { Copy, Dialog, Dropdown, Link, More, Search, useT } from './ui'
import { NewRepository, RepoMenu, RepositoryHost } from './repository-actions'
import { RepoBatch, RepoMeta, Star } from './stars'

function Command({ value, label }: { value: string; label: string }) {
  const t = useT()
  return <div className="bgh-command"><code>{value}</code><Copy text={value} label={t('copyCommand')} context={label} /></div>
}

/** The user runs account-changing commands in their terminal. These affect all local gh clients. */
export function Connect({ host, retry }: { host: string; retry(): void }) {
  const t = useT()
  return <section className="bgh-connect">
    <h2>{t('signedOut')}</h2>
    <p>{t('loginHelp')}</p>
    <Command label={t('signedOut')} value={`gh auth login --hostname ${host} --web`} />
    <div className="bgh-actions">
      <Button variant="outline" size="sm" icon={<IconRefreshOutlineRegular size={14} />} onClick={retry}>{t('refresh')}</Button>
      <Link href="https://cli.github.com/">{t('install')}</Link>
    </div>
  </section>
}

export function Account({ status, close, refresh }: { status: Status; close(): void; refresh(): void }) {
  const t = useT()
  const { host, login, accounts } = status
  const other = accounts.filter(name => name !== login)
  return <Dialog title={t('accounts')} close={close} small footer={
    <Button variant="outline" onClick={refresh} icon={<IconRefreshOutlineRegular size={14} />}>{t('refresh')}</Button>
  }>
    <div><strong>@{login}</strong> · {host}<p className="bgh-secondary">{t('authSource')} · {status.source === 'env' ? t('environment') : 'GitHub CLI'}</p></div>
    {status.source === 'env' ? <p>{t('envHelp')}</p> : <>
      <p>{t('manages')}</p>
      {!!other.length && <section className="bgh-field"><strong>{t('switch')}</strong>
        {other.map(name => <Command key={name} label={t('switch') + ' · @' + name} value={`gh auth switch --hostname ${host} --user ${name}`} />)}
      </section>}
      <section className="bgh-field"><strong>{t('loginOther')}</strong><Command label={t('loginOther')} value={`gh auth login --hostname ${host} --web`} /></section>
      <section className="bgh-field"><strong>{t('logOut')}</strong><Command label={t('logOut') + ' · @' + login} value={`gh auth logout --hostname ${host} --user ${login}`} /></section>
    </>}
  </Dialog>
}

interface RepositoryListProps {
  status: Status
  recent?: string[]
  current: string
  select(name: string): void
  refresh(): void
  pickOnSubmit?: boolean
  revision?: number
  toolbar?: React.ReactNode
  children?: React.ReactNode
}

/** Repository search and paginated discovery shared by the picker and the empty workspace. */
export function RepositoryList({ status, recent, current, select: choose, refresh, pickOnSubmit = false, revision = 0, toolbar, children }: RepositoryListProps) {
  const t = useT()
  const [text, setText] = React.useState('')
  const [scope, setScope] = React.useState<'all' | 'mine' | 'public'>('all')
  const search = useSearchTerm(text, scope)
  const { term, waiting } = search
  const idle = !!toolbar && !!current && !term && scope === 'all'
  const reset = () => { setText(''); setScope('all') }
  const select = (name: string) => { reset(); choose(name) }
  const needsQuery = scope === 'public' && !term
  const page = usePages<'repos'>(status.login!, idle || waiting || needsQuery ? null : {
    op: 'repos', query: term, scope: scope === 'all' ? undefined : scope,
  }, revision)
  const showShortcuts = !term && scope === 'all'
  const home = status.workspace.repo
  const saved = useRead<'favorites'>(status.login!, recent && !idle ? { op: 'favorites' } : null)
  const [override, setPins] = React.useState<string[]>()
  const [saving, setSaving] = React.useState(false)
  const [failed, fail] = React.useState(false)
  const controller = React.useRef<AbortController | null>(null)
  React.useEffect(() => () => controller.current?.abort(), [])
  const pins = override ?? saved.value ?? []
  const pinned = pins.some(name => name.toLowerCase() === current.toLowerCase())
  const shortcuts = [...new Set([...pins, ...(recent ?? [])])].filter(name => name !== home)
  const items = page.items.filter(item => !showShortcuts || (item.name !== home && !shortcuts.includes(item.name)))
  async function toggle() {
    if (saving || !current) return
    const abort = controller.current = new AbortController()
    setSaving(true)
    fail(false)
    try {
      const list = await request<'favorites'>(status.login!, { op: 'favorites', repo: current, pin: !pinned }, abort.signal)
      if (list) setPins(list)
      else fail(true)
    } catch { if (!abort.signal.aborted) fail(true) }
    finally { if (!abort.signal.aborted) setSaving(false) }
  }
  React.useEffect(() => {
    if (!pickOnSubmit || !search.submitted || page.loading) return
    search.cancel()
    const first = (showShortcuts && (home || shortcuts[0])) || items[0]?.name
    if (first && !page.error) select(first)
  })
  const manage = !!React.useContext(RepositoryHost)
  const rows = [
    ...(showShortcuts && home ? [{ name: home, meta: t('workspace') }] : []),
    ...(showShortcuts ? shortcuts.map(name => ({ name, meta: t(pins.includes(name) ? 'pinned' : 'recentRepo') })) : []),
    ...items.map(item => ({ name: item.name, meta: [t(item.private ? 'private' : 'public'), item.description].filter(Boolean).join(' · ') })),
  ]
  const row = ({ name, meta }: typeof rows[number]) => (
    <li key={name}><Button className="bgh-row" onClick={() => select(name)}>
      <IconFolderCloseRegular size={16} />
      <span className="bgh-row-text"><strong>{name}</strong><span>{meta}</span><RepoMeta name={name} /></span>
      {name === current && <IconCheckOutlineRegular size={16} />}
    </Button>{manage && <Star status={status} repo={name} />}<RepoMenu status={status} repo={name} select={select} /></li>
  )
  const field = <div className="bgh-repo-search" onKeyDownCapture={e => {
    if (toolbar && e.key === 'Escape' && !e.nativeEvent.isComposing && e.target instanceof Element && e.target.tagName === 'INPUT') {
      e.preventDefault()
      e.stopPropagation()
      reset()
    }
  }}>
      <Search focus={pickOnSubmit} value={text} change={setText} label={t('searchRepo')}
        submit={search.submit} cancel={search.cancel} />
      <Dropdown<typeof scope> label={t('repoScope')} value={scope} select={setScope} items={[
        { id: 'all', label: t('allRepos') }, { id: 'mine', label: t('myRepos') },
        { id: 'public', label: t('publicRepos') },
      ]} />
    </div>
  return <>
    {toolbar ? <header className="bgh-heading bgh-global">
      <h1>{t('panel')}</h1>{field}
      <div className="bgh-actions"><NewRepository status={status} select={select} />{toolbar}</div>
    </header> : <>
      {manage && <div className="bgh-repo-tools"><span className="bgh-secondary">@{status.login} · {status.host}</span>
        <NewRepository status={status} select={select} /></div>}
      {field}
    </>}
    {children && <div className="bgh-catalog" hidden={!idle}>{children}</div>}
    {!idle && <>
    {toolbar && <div className="bgh-repo-tools">
      <h2>{t(current || term ? 'repoResults' : 'noRepository')}</h2>
      {current && <Button size="sm" onClick={reset}>{t('backRepo')}</Button>}
    </div>}
    {toolbar && !current && !term && <p className="bgh-secondary">{t('noRepoListHelp')}</p>}
    {saved.value && current && showShortcuts && <div className="bgh-actions">
      <Button size="sm" variant="outline" disabled={saving} onClick={toggle}>{t(pinned ? 'unpinRepo' : 'pinRepo')}</Button>
      <span className="bgh-secondary">{current}</span>
    </div>}
    {(failed || saved.error) && <span role="alert">{t(saved.error ?? 'storageError')}</span>}
    <ul className="bgh-repos">
      {manage ? Array.from({ length: Math.ceil(rows.length / 25) }, (_, i) => {
        const group = rows.slice(i * 25, i * 25 + 25)
        return <RepoBatch key={i} status={status} names={group.map(r => r.name)}>{group.map(row)}</RepoBatch>
      }) : rows.map(row)}
    </ul>
    {!waiting && !page.loading && !page.error && !items.length && !((home || shortcuts.length) && showShortcuts)
      && <div className="bgh-message">{t(needsQuery ? 'enterRepo' : term ? 'noResults' : 'noRepos')}</div>}
    <More page={waiting ? { ...page, loading: true } : page} refresh={refresh} />
    </>}
  </>
}

export function RepositoryPicker({ status, recent, current, select, close, refresh, revision }: RepositoryListProps & { close(): void }) {
  const t = useT()
  return <Dialog title={t('chooseRepo')} close={close}>
    <RepositoryList status={status} recent={recent} current={current} select={select} refresh={refresh}
      revision={revision} pickOnSubmit />
  </Dialog>
}
