import * as React from 'react'
import { Button, IconBranchOutlineRegular, IconChevronDownOutlineRegular, IconChevronLeftOutlineRegular,
  Tag, IconCheckCircleOutlineRegular, IconPlusOutlineRegular, IconUserOutlineRegular,
  IconRefreshOutlineRegular, Toast } from '@deepseek-ai/dsh-client-ui-primitives'
import type { Kind, ListQuery, Status, Target, Written, WriteAction } from '../src/contracts'
import type { Key, Translate } from './locales'
import { IssueGlyph, Language, Loading, More, Notice, useT, Dropdown, Search, timeText, Link } from './ui'
import { PanelReads, scopeKey, type PanelMemory } from './cache'
import { ReadCache, useSearchTerm, usePages, useRead } from './data'
import { History } from './history'
import { SourceBrowser } from './source'
import { Actions } from './actions'
import { ReleaseList } from './releases'
import { Account, Connect, RepositoryList, RepositoryPicker } from './connection'
import { RepoMenu, RepositoryHost, type RepositoryServices } from './repository-actions'
import { Stars, Star, RepoBatch } from './stars'
import { DetailPage, type Section } from './detail'
import type { Jump } from './references'
import { Editor, type EditorMode } from './editor'
import { useWorkspace, type Selector, type WorkspaceHooks } from './workspace'

interface PanelProps extends WorkspaceHooks, RepositoryServices {
  memory: PanelMemory
  t: Translate
  useLocale: Selector<{ active: string }>
  restore(): Navigation | undefined
  jump(): Jump | undefined
  entered(jump: Jump | undefined): void
  seenHost(value: string): void
  returnToSession(): void
  remember(state: Navigation): void
  start(workspaceId: string, prompt: string): void
}

export interface Navigation extends Omit<ListQuery, 'page'> {
  workspaceId?: string
  login: string
  host: string
  workspaceRepo: string | null
  number?: number
  section?: Section
  recent?: string[]
  extra?: 'code' | 'releases' | 'actions' | 'history'
}

export interface PanelContext {
  status: Status
  login: string
  locale: string
  revision: number
  workspaceId?: string
  start: PanelProps['start']
  refresh(): void
  can(action: WriteAction): boolean
  edit(mode: EditorMode): void
}

function initial(status: Status, workspaceId?: string): Navigation {
  return { workspaceId, workspaceRepo: status.workspace.repo, host: status.host, login: status.login!, repo: status.workspace.repo ?? '', kind: 'issue',
    extra: 'code', query: '', state: 'open', filter: 'all', sort: 'updated' }
}

export function Panel(props: PanelProps) {
  const { t } = props
  const locale = props.useLocale(s => s.active)
  const [jump] = React.useState(props.jump)
  React.useLayoutEffect(() => props.entered(jump), [jump])
  const sessionId = props.useSessions(s => Object.values(s.byId).find(x => (x.retainedBy.mainView ?? 0) > 0)?.id)
  const workspaceId = useWorkspace(props, sessionId)
  const { memory } = props
  const [saved] = React.useState(() => jump ? undefined : memory.resume(workspaceId))
  const [revision, reset] = React.useReducer((n: number) => n + 1, 0)
  const [stars, changed] = React.useReducer((n: number) => n + 1, 0)
  const access = useRead<'status'>(undefined, { op: 'status', workspaceId, refresh: revision > 0 }, revision)
  // Only resume the last panel in the same workspace, while rechecking gh live.
  const recent = saved && saved === memory.resume(workspaceId) && !revision && !access.error ? saved : undefined
  const status = access.value ?? recent?.status
  const scope = status?.login ? scopeKey(workspaceId, status) : undefined
  const reads = React.useMemo(() => recent && scope === scopeKey(workspaceId, recent.status)
    ? recent.reads : new PanelReads(), [scope, revision])
  React.useLayoutEffect(() => {
    if (access.value?.login) memory.remember(workspaceId, access.value, reads)
    else if (!recent) memory.clear()
  }, [workspaceId, access.value, recent, reads, memory])
  const refresh = () => { memory.clear(); reset() }
  React.useEffect(() => { if (status) props.seenHost(status.host) }, [status?.host])
  const incoming = jump && jump.sessionId === sessionId ? jump : undefined
  const mismatch = incoming && status && incoming.host !== status.host
  return <Language.Provider value={t}>
    <main className="bgh-panel" aria-label={t('panel')} data-bgh="">
      {mismatch ? <div className="bgh-page">
        <header className="bgh-heading"><Button size="sm" icon={<IconChevronLeftOutlineRegular size={14} />}
          onClick={props.returnToSession}>{t('backSession')}</Button></header>
        <Notice error="differentHost" />
      </div> : status?.login ? <ReadCache.Provider value={reads}>
        <Stars.Provider value={{ revision: stars + revision, changed, locale }}>
        <RepositoryHost.Provider value={props}>
          <Browser key={scope} {...props} incoming={incoming} status={status}
            workspaceId={workspaceId} locale={locale} refresh={refresh} refreshKey={revision} />
        </RepositoryHost.Provider>
        </Stars.Provider>
      </ReadCache.Provider>
        : <div className="bgh-page"><div className="bgh-heading">{incoming &&
          <Button size="sm" icon={<IconChevronLeftOutlineRegular size={14} />} onClick={props.returnToSession}>{t('backSession')}</Button>}
          <h1>{t('panel')}</h1></div>
          {access.error ? <><Notice error={access.error} retry={refresh} />
            {access.error === 'gh-missing' && <Link href="https://cli.github.com/">{t('install')}</Link>}</>
            : status ? <Connect host={status.host} retry={refresh} /> : <Loading main />}
        </div>}
    </main>
  </Language.Provider>
}

interface BrowserProps extends PanelProps {
  incoming?: Jump
  status: Status
  workspaceId?: string
  locale: string
  refresh(): void
  refreshKey: number
}

function Browser({ t, status, locale, start, workspaceId, restore, remember, refresh, refreshKey, incoming, returnToSession }: BrowserProps) {
  const [nav, setNav] = React.useState<Navigation>(() => {
    if (incoming) return { ...initial(status, workspaceId), ...incoming.target, extra: undefined }
    const saved = restore()
    return saved && saved.login === status.login && saved.host === status.host && saved.workspaceId === workspaceId
      && saved.workspaceRepo === status.workspace.repo ? saved : initial(status, workspaceId)
  })
  const { repo, kind, number, login } = nav
  const [dialog, show] = React.useState<'repo' | 'account' | EditorMode>()
  const reads = React.useContext(ReadCache)
  const [revision, bump] = React.useReducer((n: number) => n + 1, 0)
  const reload = () => { reads?.clear(); bump() }
  const [listRevision, syncList] = React.useState(0)
  const [visited, visit] = React.useState(!number)
  const [result, notify] = React.useState<Written>()
  const opener = React.useRef<HTMLElement | null>(null)
  const list = React.useRef<HTMLDivElement>(null)
  const top = React.useRef(0)
  const update = (patch: Partial<Navigation>) => setNav(prev => ({ ...prev, ...patch }))
  React.useLayoutEffect(() => { if (!incoming) remember(nav) }, [nav, incoming, remember])
  const goBack = () => {
    if (incoming) { returnToSession(); return }
    visit(true)
    syncList(revision)
    update({ number: undefined, section: undefined })
    requestAnimationFrame(() => {
      if (list.current) list.current.scrollTop = top.current
      const control = opener.current?.isConnected ? opener.current : list.current?.querySelector<HTMLInputElement>('.bgh-catalog input[type="search"]')
      control?.focus({ preventScroll: true })
    })
  }
  const open = (id: number, button?: HTMLElement) => {
    top.current = list.current?.scrollTop ?? 0
    opener.current = button ?? null
    update({ number: id, section: undefined })
  }
  const ctx: PanelContext = {
    status, login, locale, revision, start, workspaceId, edit: show, refresh,
    can: action => !status.readOnly && (status.allowedActions.includes('*') || status.allowedActions.includes(action)),
  }
  const make = kind === 'issue' ? 'newIssue' : 'newPull'
  const create = ctx.can(kind === 'issue' ? 'issue.create' : 'pr.create') && repo
    ? <Button variant="primary" size="sm" className="bgh-action" icon={<IconPlusOutlineRegular size={13} />}
      onClick={() => show({ type: make })}>{t(make)}</Button> : null
  const close = () => show(undefined)
  const chooseRepo = (name: string) => {
    if (name !== repo) setNav({ ...initial(status, workspaceId), repo: name,
      recent: [...new Set([name, repo, ...(nav.recent ?? [])])].filter(Boolean).slice(0, 6) })
    close()
  }
  const target: Target | undefined = number ? { repo, kind, number } : undefined
  return <>
    {!incoming && visited && <div className="bgh-pane" hidden={!!number} ref={list}>
      <div className={repo ? 'bgh-page' : 'bgh-page bgh-repo-home'}>
        <RepositoryList key={repo} status={status} current={repo} recent={nav.recent}
          refresh={refresh} revision={refreshKey} select={chooseRepo} toolbar={<>
            <Button size="sm" icon={<IconUserOutlineRegular size={14} />} onClick={() => show('account')}
              aria-label={t('accounts') + ' · ' + login} className="bgh-login"><span>{login}</span></Button>
            <Button variant="outline" size="sm" icon={<IconRefreshOutlineRegular size={14} />}
              aria-label={t('refresh')} className="bgh-refresh" onClick={refresh}><span>{t('refresh')}</span></Button>
            {!repo && <Button size="sm" onClick={() => show('repo')}>{t('chooseRepo')}</Button>}
          </>}>
          {repo && <>
            <div className="bgh-heading bgh-repository">
              <div className="bgh-name">
                <Button size="sm" className="bgh-repo" onClick={() => show('repo')}
                  aria-label={repo ? t('switchRepo') + ' · ' + repo : t('chooseRepo')}>
                  <span>{repo || t('chooseRepo')}</span><IconChevronDownOutlineRegular size={12} />
                </Button>
                {repo && <RepoBatch key={repo} status={status} names={[repo]}>
                  <Star repo={repo} status={status} />
                  <RepoMenu repo={repo} status={status} select={chooseRepo} />
                </RepoBatch>}
                {(status.readOnly || !status.allowedActions.length) && <span className="bgh-quiet">{t('readOnly')}</span>}
              </div>
              {nav.extra === 'code' ? <Link href={'https://' + status.host + '/' + repo}>{t('viewWeb')}</Link> : nav.extra && repo
                ? <Link href={'https://' + status.host + '/' + repo + '/' + (nav.extra === 'history' ? 'commits' : nav.extra)}>{t('viewWeb')}</Link>
                : create}
            </div>
            <Catalog nav={nav} ctx={{ ...ctx, revision: listRevision }} update={update} open={open} />
          </>}
        </RepositoryList>
      </div>
    </div>}
    {target && <div className="bgh-pane bgh-detail-pane" key={target.number}>
      <div className="bgh-page">
        <header className="bgh-heading">
          <div className="bgh-name">
            <Button size="sm" className="bgh-back" icon={<IconChevronLeftOutlineRegular size={14} />}
              onClick={goBack}>{t(incoming ? 'backSession' : kind)}</Button>
            <span className="bgh-crumb">{repo} #{number}</span>
          </div>
          <Button size="sm" variant="outline" aria-label={t('refresh')} icon={<IconRefreshOutlineRegular size={14} />} onClick={reload}>{t('refresh')}</Button>
        </header>
        <DetailPage ctx={ctx} target={target} back={goBack}
          section={nav.section ?? 'comments'} change={section => update({ section })} />
      </div>
    </div>}
    {dialog === 'account' && <Account status={status} close={close} refresh={refresh} />}
    {dialog === 'repo' && <RepositoryPicker status={status} refresh={refresh} revision={refreshKey}
      current={repo} recent={nav.recent ?? []} close={close} select={chooseRepo} />}
    {typeof dialog === 'object' && <Editor ctx={ctx} repo={repo} mode={dialog} close={close} success={value => {
      close()
      notify(value)
      if (!target) open(value.number)
      else if (dialog.type === 'review') update({ section: 'reviews' })
      else if (dialog.type === 'comment') update({ section: 'latest' })
      reload()
    }} />}
    {result && <Toast text={result.ignored.length ? t('partial') + ' · ' + result.ignored.map(t).join(', ') : t('published')}
      tone={result.ignored.length ? undefined : 'success'} onDone={() => notify(undefined)} />}
  </>
}

function filters<V extends string>(t: Translate, values: Record<V, Key>) {
  return (Object.keys(values) as V[]).map(id => ({ id, label: t(values[id]) }))
}

function Catalog({ nav, ctx, update, open }: {
  nav: Navigation; ctx: PanelContext; update(value: Partial<Navigation>): void; open(id: number, el?: HTMLButtonElement): void
}) {
  const t = useT()
  const { kind, state, filter, sort, repo } = nav
  const search = useSearchTerm(nav.query, JSON.stringify([repo, kind, state, filter, sort]))
  const { term, waiting } = search
  const numbered = /^#?([1-9]\d{0,9})$/u
  const direct = numbered.exec(nav.query.trim())?.[1]
  const page = usePages<'list'>(ctx.login, nav.extra || direct || waiting ? null : {
    op: 'list', repo, kind, state, filter, sort, query: term,
  }, ctx.revision)
  React.useEffect(() => {
    if (nav.extra || !search.submitted || page.loading) return
    search.cancel()
    if (!page.error && page.items[0]) open(page.items[0].number)
  })
  const tab = nav.extra ?? kind
  const switchKind = (next: Kind | NonNullable<Navigation['extra']>) => {
    search.cancel()
    if (next !== 'issue' && next !== 'pr') update({ extra: next })
    else if (next === kind) update({ extra: undefined })
    else update({ extra: undefined, kind: next, state: 'open', filter: 'all', query: '' })
  }
  return <>
    <div className="bgh-filters">
      <div className="bgh-tabs" role="group" aria-label={t('type')}>
        {(['code', 'issue', 'pr', 'releases', 'actions', 'history'] as const).map(value => <Button size="sm" key={value} className="bgh-tab"
          aria-pressed={tab === value} onClick={() => switchKind(value)}>{t(value)}</Button>)}
      </div>
      {!nav.extra && <div className="bgh-controls">
        <Dropdown label={t('status')} value={state} select={state => update({ state })}
          items={filters(t, { open: 'open', closed: 'closed', merged: 'merged', all: 'all' }).filter(x => kind === 'pr' || x.id !== 'merged')} />
        <Dropdown label={t('filter')} value={filter} select={filter => update({ filter })}
          items={filters(t, { all: 'everyone', mine: 'mine', assigned: 'assigned', review: 'review' }).filter(x => kind === 'pr' || x.id !== 'review')} />
        <Dropdown label={t('sort')} value={sort} select={sort => update({ sort })}
          items={filters(t, { updated: 'updated', created: 'created', comments: 'mostComments' })} />
      </div>}
    </div>
    {nav.extra === 'code' ? <SourceBrowser ctx={ctx} repo={repo} /> : nav.extra === 'history' ? <History ctx={ctx} repo={repo} /> : nav.extra === 'actions' ? <Actions ctx={ctx} repo={repo} /> : nav.extra ? <ReleaseList ctx={ctx} repo={repo} /> : <>
    <Search value={nav.query} label={t(kind === 'issue' ? 'findIssue' : 'findPull')} change={query => update({ query })}
      submit={direct ? () => open(Number(direct)) : search.submit} cancel={search.cancel} />
    {direct && <Button size="sm" className="bgh-direct" onClick={event => open(Number(direct), event.currentTarget)}>
      {t(kind)} #{direct}
    </Button>}
    {!direct && <><ul className="bgh-list" aria-label={t(kind)} aria-busy={waiting || page.loading}>
      {page.items.map(item => {
        const Icon = kind === 'pr' ? IconBranchOutlineRegular : item.state === 'open' ? IssueGlyph : IconCheckCircleOutlineRegular
        return <li key={item.number}><Button className="bgh-row" onClick={event => open(item.number, event.currentTarget)}>
          <span className="bgh-glyph" data-state={item.draft ? 'draft' : item.state}><Icon size={16} /></span>
          <span className="bgh-row-text">
            <strong dir="auto">{item.title}</strong>
            <span>{['#' + item.number, item.author && '@' + item.author, item.draft ? t('draft') : t(item.state),
              item.comments ? item.comments + ' ' + t(item.comments === 1 ? 'singleComment' : 'commentCount') : ''].filter(Boolean).join(' · ')}</span>
          </span>
          <span className="bgh-tags">{item.labels.slice(0, 2).map(tag => <Tag key={tag} tone="neutral"><bdi>{tag}</bdi></Tag>)}</span>
          <time dateTime={item.updatedAt}>{timeText(item.updatedAt, ctx.locale)}</time>
        </Button></li>
      })}
    </ul>
    <More main={!page.items.length} page={waiting ? { ...page, loading: true } : page} refresh={ctx.refresh} />
    {!waiting && !page.items.length && !page.loading && !page.error && <div className="bgh-empty">
      {filter !== 'all' || term || (state !== 'open' && state !== 'all') ? <>
        <p>{t('noResults')}</p>
        <Button variant="outline" size="sm" onClick={() => update({ query: '', state: 'open', filter: 'all' })}>{t('reset')}</Button>
      </> : state === 'open' ? <>
        <p>{t(kind === 'issue' ? 'noOpenIssue' : 'noOpenPull')}</p>
        <Button variant="outline" size="sm" onClick={() => update({ state: 'all' })}>{t('showAll')}</Button>
      </> : <p>{t(kind === 'issue' ? 'noIssue' : 'noPull')}</p>}
    </div>}</>}
    </>}
  </>
}
