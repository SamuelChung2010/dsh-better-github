import * as React from 'react'
import { Button, IconBranchOutlineRegular, IconCheckCircleOutlineRegular, IconChevronDownOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { Entry, Kind, Status, Target } from '../src/contracts'
import { Connect, RepositoryPicker } from './connection'
import { usePages, useRead, useSearchTerm } from './data'
import { issueLookup, issueQuote, objectUrl } from './handoff'
import type { Translate } from './locales'
import { Dialog, Dropdown, IssueGlyph, Language, Loading, More, Notice, Search, retryRead, useT } from './ui'
import { useWorkspace, type Selector, type WorkspaceHooks } from './workspace'

type CommandSession = { sessionId: string }
type Icon = React.ComponentType<{ size?: number }>
interface ImportScope {
  commandUi: { register(command: {
    name: string; label(): string; description(): string; icon: Icon; available(session: CommandSession): boolean
    ui: { kind: 'action'; run(session: CommandSession): void }
  }): () => void }
  slots: {
    inject(name: string, create: () => () => void): unknown
    register(spec: { name: string; id: string; locale: string; inject(sessionId: string): Binding },
      view: typeof ImportOverlay): () => void
  }
}

export interface ImportContext {
  inject(services: string[], fn: (scope: ImportScope) => void): unknown
}

interface Binding {
  originId: string
  listen(open: (kind: Kind) => void): () => void
}
interface Composer extends WorkspaceHooks, Binding {
  t: Translate
  inputActions: { insertQuote(text: string, summary: ReturnType<typeof issueQuote>['summary']): boolean }
  useInput: Selector<{ draft: string }>
}

/** Only a mounted session's own editor can receive its import. No global active-session guess. */
export function installImport(ctx: ImportContext, locale: string, t: Translate, icon: Icon) {
  ctx.inject(['commandUi', 'slots'], scope => {
    const name = 'conversation.input.overlay'
    scope.slots.inject(name, () => {
      const openers = new Map<string, (kind: Kind) => void>()
      const release = scope.slots.register({
        name, id: locale + '.import', locale,
        inject: originId => ({
          originId,
          listen(open) {
            openers.set(originId, open)
            return () => { if (openers.get(originId) === open) openers.delete(originId) }
          },
        }),
      }, ImportOverlay)
      const unregister = (['issue', 'pr'] as const).map(kind => scope.commandUi.register({
        name: 'github-' + kind, label: () => t(kind === 'pr' ? 'importPr' : 'importIssue'),
        description: () => t(kind === 'pr' ? 'prHint' : 'importHint'), icon,
        available: ({ sessionId }) => openers.has(sessionId),
        ui: { kind: 'action', run: ({ sessionId }) => openers.get(sessionId)?.(kind) },
      }))
      return () => { unregister.forEach(stop => stop()); openers.clear(); release() }
    })
  })
}

function ImportOverlay(props: Composer) {
  const [active, setActive] = React.useState<{ originId: string; kind: Kind }>()
  const { originId, listen } = props
  React.useLayoutEffect(() => listen(kind => setActive({ originId, kind })), [originId, listen])
  if (active?.originId !== originId) return null
  return <Language.Provider value={props.t}>
    <ImportDialog key={active.kind} kind={active.kind} composer={props} close={() => setActive(undefined)} />
  </Language.Provider>
}

type DialogProps = { kind: Kind; composer: Composer; close(): void }

function ImportDialog({ kind, composer, close }: DialogProps) {
  const t = useT()
  const workspaceId = useWorkspace(composer, composer.originId)
  const [revision, refresh] = React.useReducer((n: number) => n + 1, 0)
  const access = useRead<'status'>(undefined, { op: 'status', workspaceId, refresh: revision > 0 }, revision)
  const status = access.value
  if (access.error || (status && !status.login)) return <Dialog title={t(kind === 'pr' ? 'importPr' : 'importIssue')} close={close} small>
    {access.error ? <Notice error={access.error} retry={refresh} /> :
      status ? <Connect host={status.host} retry={refresh} /> : <Loading />}
  </Dialog>
  return <Picker kind={kind} key={JSON.stringify([workspaceId, revision])} status={status} composer={composer} close={close} refresh={refresh} />
}

function Picker({ kind, status, composer, close, refresh }: DialogProps & { status?: Status; refresh(): void }) {
  const t = useT()
  const [selection, setRepo] = React.useState<string>()
  const repo = selection ?? status?.workspace.repo ?? ''
  const [choosing, choose] = React.useState(false)
  const [text, setText] = React.useState('')
  const [state, filter] = React.useState<'open' | 'all' | 'closed'>('open')
  const [picked, pick] = React.useState<Target>()
  const [refused, refuse] = React.useState(false)
  const search = useSearchTerm(text, state)
  const { term, waiting } = search
  const { target, error } = status ? issueLookup(status.host, repo, term, kind) : {}
  const browsing = !!status && !choosing && !waiting && !target && !error && !!repo
  const page = usePages<'list'>(status?.login ?? '', browsing ? {
    op: 'list', repo, kind, filter: 'all', sort: 'updated', state, query: term,
  } : null)
  const focus = picked ?? target
  const detail = useRead<'detail'>(status?.login ?? undefined, focus && !waiting && !choosing ? { op: 'detail', ...focus } : null)
  const draft = composer.useInput(input => input.draft)
  const imported = React.useMemo(() => new Set(draft.toLowerCase().match(/> https:\/\/[^\s]+(?=\n)/gu)), [draft])
  const included = (item: Target) => !!status && imported.has('> ' + objectUrl(status.host, item).toLowerCase())
  const input = React.useRef<HTMLInputElement>(null)
  const buttons = React.useRef<(HTMLButtonElement | null)[]>([])
  const rows: Entry[] = target ? detail.value ? [detail.value] : [] : page.items
  const rowTarget = (item: Entry): Target => target ?? { repo, kind, number: item.number }

  function move(index: number, delta: 1 | -1) {
    for (let i = index + delta; i >= 0 && i < rows.length; i += delta) {
      const button = buttons.current[i]
      if (button && !button.disabled) { button.focus(); return }
    }
    if (delta < 0) input.current?.focus()
  }

  function reset() {
    pick(undefined)
    refuse(false)
    search.cancel()
  }
  React.useEffect(() => {
    if (!status || !search.submitted || waiting || page.loading || (target && !detail.value && !detail.error)) return
    search.cancel()
    if (!picked && !page.error && rows[0] && !included(rowTarget(rows[0]))) pick(rowTarget(rows[0]))
  })
  React.useEffect(() => {
    if (!status || !picked || !detail.value || detail.value.number !== picked.number) return
    pick(undefined)
    if (included(picked)) return
    const quote = issueQuote(t, status.host, picked, detail.value)
    if (composer.inputActions.insertQuote(quote.text, quote.summary)) close()
    else refuse(true)
  }, [picked, detail.value])

  if (choosing && status) return <RepositoryPicker status={status} current={repo} refresh={refresh}
    close={() => choose(false)} select={name => { setRepo(name); setText(''); choose(false) }} />
  const failed = detail.error ?? (!page.items.length && page.error)
  return <Dialog title={t(kind === 'pr' ? 'importPr' : 'importIssue')} close={close}>
    <div className="bgh-inline">
      <Button size="sm" className="bgh-repo" disabled={!status} aria-label={t('switchRepo') + ' · ' + (target?.repo ?? repo)}
        onClick={() => { reset(); choose(true) }}>
        <span>{status ? target?.repo ?? (repo || t('chooseRepo')) : t('workspace')}</span><IconChevronDownOutlineRegular size={12} />
      </Button>
      {!target && repo && <Dropdown label={t('status')} value={state} select={next => { reset(); filter(next) }}
        items={(['open', 'closed', 'all'] as const).map(id => ({ id, label: t(id) }))} />}
    </div>
    <Search focus inputRef={input} onDown={() => move(-1, 1)} label={t(kind === 'pr' ? 'searchPr' : 'searchImport')} value={text} change={value => { reset(); setText(value) }}
      submit={search.submit} cancel={search.cancel} />
    <div className="bgh-import-results">
      {refused && <Notice error="quoteRefused" />}
      {error ? <Notice error={error} /> : failed ?
        <Notice error={failed} retry={retryRead(failed, detail.error ? detail.retry : page.retry, refresh)} /> :
        !status || waiting || picked || (target && !detail.value) || (page.loading && !rows.length) ? <Loading /> :
        !repo && !target ? <p className="bgh-secondary">{t('noRepoHelp')}</p> :
        <>
          {!!rows.length && <ul className="bgh-repos">
            {rows.map((item, index) => {
              const Icon = kind === 'pr' ? IconBranchOutlineRegular : item.state === 'open' ? IssueGlyph : IconCheckCircleOutlineRegular
              const source = rowTarget(item)
              const added = included(source)
              return <li key={item.number}><Button className="bgh-row" disabled={added}
                ref={node => { buttons.current[index] = node }}
                onKeyDown={event => {
                  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
                  event.preventDefault()
                  move(index, event.key === 'ArrowDown' ? 1 : -1)
                }}
                onClick={() => { refuse(false); pick(source) }}>
                <span className="bgh-glyph" data-state={item.state}><Icon size={16} /></span>
                <span className="bgh-row-text">
                  <strong dir="auto">{item.title}</strong>
                  <span>{['#' + item.number, item.author && '@' + item.author, t(item.draft ? 'draft' : item.state), added && t('imported')].filter(Boolean).join(' · ')}</span>
                </span>
              </Button></li>
            })}
          </ul>}
          {!rows.length && !page.loading && <div role="status" className="bgh-message">
            {t(term || state === 'closed' ? 'noResults' : kind === 'pr' ? (state === 'open' ? 'noOpenPull' : 'noPull') : state === 'open' ? 'noOpenIssue' : 'noIssue')}
          </div>}
          {!target && <More page={page} refresh={refresh} />}
        </>}
    </div>
  </Dialog>
}
