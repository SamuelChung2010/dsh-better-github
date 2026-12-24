import { createHash } from 'node:crypto'
import { GhError, isRepository } from './gh.js'
import { isSha } from './projections.js'

type Marks = [string, string][]
const capacity = 500
const spec = {
  name: 'dsh_better_github_review', version: 1, tables: {},
  global: {
    initial: [] as Marks,
    schema: {
      parse(raw: unknown): Marks {
        if (!Array.isArray(raw) || raw.length > capacity || raw.some(entry =>
          !Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== 'string' ||
          !/^[a-f0-9]{64}$/u.test(entry[0]) || !isSha(entry[1]))) throw new Error('Invalid review marks')
        return raw
      },
    },
  },
}

interface Domain {
  global: { get(): Marks; set(value: Marks): Promise<void> }
  close(): Promise<void>
}
interface Facility { open(specification: typeof spec): Promise<Domain> }

/** Lazy per-plugin handle. Serialize read/modify/write across windows, including disposal. */
export function baselines(provider: () => unknown) {
  let domain: Domain | undefined
  let chain = Promise.resolve()
  let closed = false
  return {
    access(host: string, login: string, repo: string, number: number, sha: string | undefined, signal: AbortSignal) {
      if (!isRepository(repo) || !Number.isSafeInteger(number) || number < 1 || number > 2147483647 ||
        (sha !== undefined && !isSha(sha))) throw new GhError('validation', 'Invalid baseline')
      const key = createHash('sha256').update([host, login, repo, number].join(':').toLowerCase()).digest('hex')
      const task = chain.then(async () => {
        if (closed) throw new GhError('cancelled', 'Plugin unloaded')
        signal.throwIfAborted()
        const service = provider() as Facility | undefined
        if (!service?.open) return { local: true, sha: null }
        try {
          domain ??= await service.open(spec)
          signal.throwIfAborted()
          const marks = domain.global.get()
          if (!sha) return { local: false, sha: marks.find(([id]) => id === key)?.[1] ?? null }
          const next = marks.filter(([id]) => id !== key)
          next.push([key, sha])
          await domain.global.set(next.slice(-capacity))
          return { local: false, sha }
        } catch { throw new GhError('storageError', 'Could not access review marks') }
      })
      chain = task.then(() => {}, () => {})
      return task
    },
    async close() { closed = true; await chain; await domain?.close() },
  }
}
