import * as React from 'react'
import { Button, IconCheckOutlineRegular, IconFolderCloseRegular, IconRefreshOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { Status } from '../src/contracts'
import { useDebounce, usePages } from './data'
import { Copy, Dialog, Link, More, Search, useT } from './ui'

function Command({ value }: { value: string }) {
  const t = useT()
  return <div className="bgh-command"><code>{value}</code><Copy text={value} label={t('copyCommand')} /></div>
}

/** The user runs account-changing commands in their terminal. These affect all local gh clients. */
export function Connect({ host, retry }: { host: string; retry(): void }) {
  const t = useT()
  return <section className="bgh-connect">
    <h2>{t('signedOut')}</h2>
    <p>{t('loginHelp')}</p>
    <Command value={`gh auth login --hostname ${host} --web`} />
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
        {other.map(name => <Command key={name} value={`gh auth switch --hostname ${host} --user ${name}`} />)}
      </section>}
      <section className="bgh-field"><strong>{t('loginOther')}</strong><Command value={`gh auth login --hostname ${host} --web`} /></section>
      <section className="bgh-field"><strong>{t('logOut')}</strong><Command value={`gh auth logout --hostname ${host} --user ${login}`} /></section>
    </>}
  </Dialog>
}

export function RepositoryPicker({ status, current, select, close, refresh }: {
  status: Status; current: string; select(name: string): void; close(): void; refresh(): void
}) {
  const t = useT()
  const [text, setText] = React.useState('')
  const term = useDebounce(text)
  const page = usePages<'repos'>(status.login!, { op: 'repos', query: term })
  const home = status.workspace.repo
  const items = page.items.filter(item => term || item.name !== home)
  const row = (name: string, meta: string) => (
    <li key={name}><Button className="bgh-row" disabled={term !== text.trim()} onClick={() => select(name)}>
      <IconFolderCloseRegular size={16} />
      <span className="bgh-row-text"><strong>{name}</strong><span>{meta}</span></span>
      {name === current && <IconCheckOutlineRegular size={16} />}
    </Button></li>
  )
  return <Dialog title={t('chooseRepo')} close={close}>
    <Search focus value={text} change={setText} label={t('searchRepo')}
      submit={() => {
        const first = (!term && home) || items[0]?.name
        if (first && term === text.trim()) select(first)
      }} />
    <ul className="bgh-repos">
      {!term && home && row(home, t('workspace'))}
      {items.map(item => row(item.name, [t(item.private ? 'private' : 'public'), item.description].filter(Boolean).join(' · ')))}
    </ul>
    {!page.loading && !page.error && !items.length && !(home && !term) && <div className="bgh-message">{t('noResults')}</div>}
    <More page={page} refresh={refresh} />
  </Dialog>
}
