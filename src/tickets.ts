import { randomUUID } from 'node:crypto'
import type { Ticket } from './contracts.js'
import { GhError } from './gh.js'

const LIFETIME = 120_000
const MAX_PENDING = 16

/** One route lifetime, one action family. Consume before awaiting any rechecks. */
export class Tickets<T extends Ticket> {
  readonly #pending = new Map<string, { preview: T; timer: NodeJS.Timeout }>()

  issue(fields: Omit<T, 'ticket' | 'expires'>): T {
    for (const [id, { preview }] of this.#pending) if (preview.expires <= Date.now()) this.dismiss(id)
    if (this.#pending.size >= MAX_PENDING) this.dismiss(this.#pending.keys().next().value!)
    const ticket = randomUUID()
    const preview = { ...fields, ticket, expires: Date.now() + LIFETIME } as T
    const timer = setTimeout(() => this.dismiss(ticket), LIFETIME).unref()
    this.#pending.set(ticket, { preview, timer })
    return structuredClone(preview)
  }

  take(ticket: string, login: string, host: string): T {
    const preview = this.#pending.get(ticket)?.preview
    this.dismiss(ticket)
    if (!preview || preview.login !== login || preview.host !== host || preview.expires <= Date.now()) {
      throw new GhError('expired', 'Preview expired.')
    }
    return preview
  }

  dismiss(ticket: string): void {
    clearTimeout(this.#pending.get(ticket)?.timer)
    this.#pending.delete(ticket)
  }

  dispose(): void {
    for (const ticket of this.#pending.keys()) this.dismiss(ticket)
  }
}
