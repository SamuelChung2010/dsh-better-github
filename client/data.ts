import * as React from 'react'
import type { Page, PanelParams, PanelResults, ResponseData } from '../src/contracts'
import type { PanelReads } from './cache'
import { errorKey, type Key } from './locales'

type Operation = keyof PanelParams
type Query<K extends Operation> = { op: K } & PanelParams[K]
type PageOp = 'history' | 'branches' | 'workflows' | 'runs' | 'jobs' | 'commits' | 'releases' | 'list' | 'repos' | 'notes' | 'files' | 'labels' | 'assignees'
type Row<K extends PageOp> = PanelResults[K]['items'][number]

function rowId(item: Row<PageOp>) {
  if (typeof item === 'string') return item
  if ('sha' in item) return 'name' in item ? item.name : item.sha
  if ('number' in item) return item.number
  if ('id' in item) return item.id
  return 'path' in item ? item.path : item.name
}

export class PanelError extends Error {
  constructor(readonly key: Key) { super(key) }
}

export function errorOf(error: unknown): Key {
  return error instanceof PanelError ? error.key : 'transport'
}

/** Connection supplies the authenticated cookie/desktop transport. Never keep a token in the client. */
export async function request<K extends Operation>(login: string | undefined, data: Query<K>, signal?: AbortSignal): Promise<PanelResults[K]> {
  const uncertain = data.op === 'confirm' || data.op === 'repoConfirm'
  let payload: ResponseData
  try {
    const response = await fetch('/api/dsh-better-github', {
      method: 'POST', signal, credentials: 'same-origin', redirect: 'error', cache: 'no-store',
      headers: { 'content-type': 'application/json', 'x-dsh-better-github': '1' },
      body: JSON.stringify({ login, data }),
    })
    if ((response.status === 401 || response.status === 403) && !response.headers.get('content-type')?.includes('application/json')) {
      throw new PanelError('hostForbidden')
    }
    payload = await response.json() as ResponseData
    if (payload?.ok !== true && payload?.ok !== false) throw new Error()
    if (payload.ok && data.op === 'repoConfirm') {
      const result = payload.value
      if (!result || !('action' in result) || typeof result.target !== 'string' || typeof result.repo !== 'string') throw new Error()
    }
    if (payload.ok && data.op === 'confirm') {
      const result = payload.value
      if (!result || !('number' in result) || !Number.isSafeInteger(result.number) || result.number <= 0
        || !('ignored' in result) || !Array.isArray(result.ignored)
        || result.ignored.some(x => x !== 'labels' && x !== 'assignees')) throw new Error()
    }
    if (!payload.ok && typeof payload.code !== 'string') throw new Error()
  } catch (error) {
    if (error instanceof PanelError) throw error
    throw new PanelError(uncertain ? 'unknown-result' : 'transport')
  }
  if (!payload.ok) {
    if (payload.code === 'validation' && (data.op === 'list' || data.op === 'repos')) {
      throw new PanelError('searchRejected')
    }
    throw new PanelError(errorKey(payload.code))
  }
  return payload.value as PanelResults[K]
}

export const ReadCache = React.createContext<PanelReads | undefined>(undefined)
const cacheable = new Set<Operation>(['source', 'tree', 'blob', 'readme', 'history', 'branches', 'workflows', 'runs', 'jobs', 'commits', 'compare', 'threads', 'releases', 'list', 'detail', 'notes', 'files', 'checks'])

interface Load<T> { key: string; value?: T; error?: Key }

/** The key includes scope and user. Old data is never painted under a new identity. */
export function useRead<K extends Operation>(login: string | undefined, data: Query<K> | null, revision = 0) {
  const [state, setState] = React.useState<Load<PanelResults[K]>>()
  const [attempt, retry] = React.useReducer((n: number) => n + 1, 0)
  const key = JSON.stringify([login, data, revision, attempt])
  const cache = React.useContext(ReadCache)
  const entry = data && cache && cacheable.has(data.op) ? JSON.stringify([login, data]) : undefined
  // Look up once per transition. Expiry alone shouldn't remove content being read.
  const cached = React.useMemo(() => entry ? cache?.get(entry) as PanelResults[K] | undefined : undefined, [key, cache])
  if (state && state.key !== key) setState(undefined)
  React.useEffect(() => {
    if (!data || cached !== undefined) return
    const generation = cache?.generation
    const controller = new AbortController()
    request<K>(login, data, controller.signal).then(
      value => {
        if (controller.signal.aborted) return
        if (entry && generation !== undefined) cache?.save(entry, value, generation)
        setState({ key, value })
      },
      error => {
        if (controller.signal.aborted) return
        const code = errorOf(error)
        if (['account-changed', 'not-connected', 'forbidden', 'hostForbidden', 'not-found'].includes(code)) cache?.clear()
        setState({ key, error: code })
      },
    )
    return () => controller.abort()
  }, [key, cache, cached])
  return { ...(state?.key === key ? state : { value: cached, error: undefined }), retry }
}

/** A single page at a time, merging by stable identity to tolerate a moving search index. */
export function usePages<K extends PageOp>(
  login: string, query: Omit<Query<K>, 'page'> | null, revision = 0, first = 1,
) {
  type Group = { key: string; page: number; data: Page<Row<K>> }
  const key = JSON.stringify([login, query, revision, first])
  const [previous, setPrevious] = React.useState<Group>()
  if (previous && previous.key !== key) setPrevious(undefined)
  const group = previous?.key === key ? previous : undefined
  const page = group?.page ?? first
  const next = useRead<K>(login, query ? { ...query, page } as Query<K> : null, revision)
  const entries = React.useMemo(() => {
    const rows = new Map<string | number, Row<K>>()
    for (const item of [...(group?.data.items ?? []), ...(next.value?.items ?? [])]) {
      rows.set(rowId(item), item)
    }
    return Array.from(rows.values())
  }, [group, next.value])
  return {
    items: entries, error: next.error, retry: next.retry, incomplete: next.value?.incomplete || group?.data.incomplete,
    loading: !!query && !next.value && !next.error, more: !!next.value?.more,
    load: () => {
      if (next.value?.more) setPrevious({ key, data: { ...next.value, items: entries }, page: page + 1 })
    },
  }
}

/** Enter flushes the debounce. Typing, leaving the field or changing filters
 * cancels the intent to open a result, independently of request cancellation. */
export function useSearchTerm(text: string, scope = '') {
  const term = text.trim()
  const [state, set] = React.useState({ term, scope, enter: false })
  const waiting = state.term !== term
  if (scope !== state.scope) set({ term, scope, enter: false })
  else if (state.enter && waiting) set({ ...state, enter: false })
  React.useEffect(() => {
    if (!waiting) return
    const timer = setTimeout(() => set({ term, scope, enter: false }), 350)
    return () => clearTimeout(timer)
  }, [term, scope, waiting])
  const cancel = () => set(old => old.enter ? { ...old, enter: false } : old)
  return {
    term, waiting, submitted: state.enter && !waiting, cancel,
    submit: () => set({ term, scope, enter: true }),
  }
}
