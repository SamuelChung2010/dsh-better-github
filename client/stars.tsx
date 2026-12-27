import * as React from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { RepoStats, Status } from '../src/contracts'
import { errorOf, request, useRead } from './data'
import { useT, timeText } from './ui'
import type { Key } from './locales'

export const Stars = React.createContext({ revision: 0, changed: () => {}, locale: 'zh' })
const Batch = React.createContext<RepoStats[] | undefined>(undefined)

export function RepoBatch({ status, names, children }: { status: Status; names: string[]; children: React.ReactNode }) {
  const { revision } = React.useContext(Stars)
  const result = useRead<'repoStats'>(status.login!, { op: 'repoStats', repos: names }, revision)
  return <Batch.Provider value={result.value ?? (result.error ? [] : undefined)}>{children}</Batch.Provider>
}

export function RepoMeta({ name }: { name: string }) {
  const stats = React.useContext(Batch)?.find(r => r.name === name)
  const { locale } = React.useContext(Stars)
  const t = useT()
  if (!stats) return null
  return <span className="bgh-repo-meta">
    {stats.language && <><i style={{ backgroundColor: stats.color }} />{stats.language} · </>}
    {stats.forks.toLocaleString()} Fork{stats.pushed && ' · ' + t('lastPush') + ' ' + timeText(stats.pushed, locale)}
  </span>
}

export function Star({ repo, status }: { repo: string; status: Status }) {
  const t = useT()
  const { changed } = React.useContext(Stars)
  const batch = React.useContext(Batch)
  const stats = batch?.find(row => row.name === repo)
  const [busy, setBusy] = React.useState(false)
  const [error, fail] = React.useState<Key>()
  const active = React.useRef<AbortController | undefined>(undefined)
  React.useEffect(() => () => active.current?.abort(), [])
  const action = stats?.starred ? 'unstar' : 'star'
  const enabled = !status.readOnly && (status.allowedActions.includes('*') || status.allowedActions.includes('repo.' + action))
  async function toggle() {
    if (!enabled || !stats || active.current) return
    const controller = active.current = new AbortController()
    const { signal } = controller
    setBusy(true)
    fail(undefined)
    try {
      const preview = await request(status.login!, { op: 'repoPreview', repo, action: 'star' }, signal)
      if (signal.aborted) return
      // Never invert what the user saw if another client already changed it.
      if (preview.action !== action || preview.repo !== repo || preview.login !== status.login || preview.host !== status.host) {
        await request(status.login!, { op: 'dismiss', ticket: preview.ticket }, signal)
        fail('starChanged')
      } else {
        const result = await request(status.login!, { op: 'repoConfirm', ticket: preview.ticket }, signal)
        if (result.repo !== repo || result.action !== action) fail('unknown-result')
      }
    } catch (e) {
      if (!signal.aborted) fail(errorOf(e))
    } finally {
      if (!signal.aborted) { setBusy(false); changed() }
      active.current = undefined
    }
  }
  const label = stats ? t(action) : t('starUnavailable')
  return <span className="bgh-star-wrap">
    <Button size="sm" variant="outline" className="bgh-star" aria-pressed={stats?.starred}
      aria-label={label + ' · ' + repo + ' · @' + status.login} title={label + ' · @' + status.login}
      disabled={!stats || busy || !enabled} onClick={toggle}>
      <svg width="16" height="16" viewBox="0 0 20 20" aria-hidden="true" stroke="currentColor"
        strokeWidth="1.6" strokeLinejoin="round" fill={stats?.starred ? 'currentColor' : 'none'}>
        <path d="M10 1.5 12.65 7 18.7 7.8 14.3 12.1 15.4 18.1 10 15.2 4.6 18.1 5.7 12.1 1.3 7.8 7.35 7Z" />
      </svg>
      {busy || !batch ? '…' : stats ? stats.starred ? 'Starred' : 'Star' : '—'}
      {stats && <b>{stats.stars.toLocaleString()}</b>}
    </Button>
    {error && <small className="bgh-error" role="alert">{t(error)}</small>}
  </span>
}
