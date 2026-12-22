import type { PanelResults, Status } from '../src/contracts'

// This store lives with a single DSH main slot. No persistence or background timers.
const lifetime = 30_000
const maxEntries = 24
const maxChars = 1_000_000
type Result = PanelResults[keyof PanelResults]

export class PanelReads {
  private entries = new Map<string, { value: Result; size: number; expires: number }>()
  private size = 0
  generation = 0

  clear() {
    this.generation++
    this.entries.clear()
    this.size = 0
  }

  get(key: string) {
    const entry = this.entries.get(key)
    return entry && entry.expires > Date.now() ? entry.value : undefined
  }

  save(key: string, value: Result, generation: number) {
    if (generation !== this.generation || value == null) return
    const size = key.length + JSON.stringify(value).length
    if (size > maxChars) return
    const now = Date.now()
    for (const [name, entry] of this.entries) {
      if (name !== key && entry.expires > now && this.entries.size < maxEntries && this.size + size <= maxChars) continue
      this.size -= entry.size
      this.entries.delete(name)
    }
    this.entries.set(key, { value, size, expires: now + lifetime })
    this.size += size
  }
}

export function scopeKey(workspaceId: string | undefined, status: Status) {
  return JSON.stringify([workspaceId, status.host, status.login, status.source, status.scopes,
    status.workspace.repo, status.readOnly, status.allowedActions, status.changes])
}

export class PanelMemory {
  private last?: { workspaceId: string; status: Status; reads: PanelReads; expires: number }

  resume(workspaceId?: string) {
    const last = this.last
    return last && last.workspaceId === workspaceId && last.expires > Date.now() ? last : undefined
  }

  remember(workspaceId: string | undefined, status: Status, reads: PanelReads) {
    if (this.last?.reads !== reads) this.clear()
    if (workspaceId && status.login) this.last = { workspaceId, status, reads, expires: Date.now() + lifetime }
  }

  clear() {
    this.last?.reads.clear()
    this.last = undefined
  }
}
