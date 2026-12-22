export type Selector<T> = <R>(select: (snapshot: T) => R) => R

interface SessionRow {
  id: string
  retainedBy: { mainView?: number }
  origin?: string
  parentId?: string
}

// Match the DSH workspace tree. The original session remains the return destination.
function groupSession(rows: Record<string, SessionRow>, current?: string) {
  let row = current ? rows[current] : undefined
  const seen = new Set<string>()
  while (row?.parentId && (row.origin === 'side' || row.origin === 'subagent')) {
    const parent: SessionRow | undefined = rows[row.parentId]
    if (!parent || seen.has(row.id)) break
    seen.add(row.id)
    row = parent
  }
  return row?.id
}

export interface WorkspaceHooks {
  useSessions: Selector<{ byId: Record<string, SessionRow> }>
  useWorkspaces: Selector<{ phase: string; items: { workspaceId: string; sessionIds: string[] }[] }>
}

export function useWorkspace(props: WorkspaceHooks, sessionId?: string) {
  const owner = props.useSessions(s => groupSession(s.byId, sessionId))
  return props.useWorkspaces(s => owner ? s.items.find(w => w.sessionIds.includes(owner))?.workspaceId
    : !sessionId && s.phase === 'ready' && s.items.length === 1 ? s.items[0]?.workspaceId : undefined)
}
