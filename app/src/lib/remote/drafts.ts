import { ONE_WRITER, PREFIX } from './device.ts'
import type { TabLocks } from './tabs.ts'
import type { Data } from './records.ts'
import { isData } from './records.ts'

export { LEFT_MARK, PREFIX } from './device.ts'

export type Slice = 'issueDrafts' | 'composerDrafts'

type Stored = { [S in Slice]?: Data }

type DraftStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export type DraftStore = {
  getState(): { [S in Slice]?: Data }
  update(next: { [S in Slice]?: Data }): unknown
  subscribe(listener: () => void): () => unknown
}

export type DraftTimers = { set(fn: () => void, ms: number): unknown; clear(id: unknown): void }

export type DraftPage = {
  document?: { visibilityState: string } | undefined
  addEventListener?(type: string, listener: (event: Event) => void): void
  removeEventListener?(type: string, listener: (event: Event) => void): void
}

export const TAKEN_PREFIX = 'legan.taken.'
export const LIMIT = 50
export const UNSENT = /^start:|:unsent$/
export const OF_FACTORY = /^(?:factory(?:-chat)?|attempt):/

function newest(map: Data): Data {
  const entries = Object.entries(map)
  let extra = entries.filter(([id]) => !UNSENT.test(id)).length - LIMIT
  return Object.fromEntries(entries.filter(([id]) => UNSENT.test(id) || extra-- <= 0))
}

export const VALID: Record<Slice, (v: unknown) => boolean> = {
  issueDrafts: v => isData(v) && typeof v['title'] === 'string' && typeof v['description'] === 'string' && Array.isArray(v['links']) && Array.isArray(v['subs']),
  composerDrafts: v => typeof v === 'string' && v.trim() !== '',
}
const SLICES = Object.keys(VALID) as Slice[]
const JUST_WRITTEN_MS = 2000
const ALONE_WITHIN_MS = 1000
const soon = () => new Promise<void>(resolve => { setTimeout(resolve) })

export function read(storage: DraftStorage, key: string): Stored {
  let saved: unknown = null
  try {
    saved = JSON.parse(String(storage.getItem(key)))
  } catch {
    return {}
  }
  if (!saved || typeof saved !== 'object') return {}
  const all = saved as Data
  return Object.fromEntries(SLICES.map(slice => {
    const map = all[slice] && typeof all[slice] === 'object' ? all[slice] : {}
    return [slice, Object.fromEntries(Object.entries(map).filter(([, v]: [string, unknown]) => VALID[slice](v)))]
  }))
}

export function write(storage: DraftStorage, key: string, stored: Stored): boolean {
  try {
    if (SLICES.some(slice => Object.keys(stored[slice] ?? {}).length)) storage.setItem(key, JSON.stringify(stored))
    else storage.removeItem(key)
    return true
  } catch {
    return false
  }
}

const keepers = new Set<() => void>()
const flushers = new Set<() => boolean>()
export const flushDrafts = (): boolean => [...flushers].map(flush => flush()).every(Boolean)
export const storedDrafts = (storage: DraftStorage | null | undefined, account: string) => (storage ? read(storage, PREFIX + account).composerDrafts ?? {} : {}) as Record<string, string>
const TIMERS: DraftTimers = { set: (fn, ms) => setTimeout(fn, ms), clear: (id: ReturnType<typeof setTimeout>) => clearTimeout(id) }

export type KeepDraftsOptions = {
  store: DraftStore
  storage: DraftStorage | null | undefined
  account: string | null | undefined
  delay?: number
  timers?: DraftTimers
  locks?: TabLocks | null
  page?: DraftPage
}

export function keepDrafts({ store, storage, account, delay = 300, timers = TIMERS, locks = null, page = globalThis }: KeepDraftsOptions): () => void {
  if (!storage || !account) return () => {}
  const key = PREFIX + account
  const saved = read(storage, key)
  const current = store.getState()
  store.update(Object.fromEntries(SLICES.map(slice => [slice, { ...saved[slice], ...current[slice] }])))
  const last = Object.fromEntries(SLICES.map(slice => [slice, store.getState()[slice] ?? {}])) as Record<Slice, Data>
  const dirty = Object.fromEntries(SLICES.map(slice => [slice, new Set<string>()])) as Record<Slice, Set<string>>
  const written = new Map<string, { slice: Slice; id: string; at: number }>()
  let timer: unknown = null
  const flush = () => {
    if (timer !== null) timers.clear(timer)
    timer = null
    const changed = SLICES.filter(slice => dirty[slice].size)
    if (!changed.length) return true
    const stored = read(storage, key)
    for (const slice of changed) {
      const next = { ...stored[slice] }
      for (const id of dirty[slice]) {
        delete next[id]
        if (VALID[slice](last[slice][id])) next[id] = last[slice][id]
      }
      stored[slice] = newest(next)
    }
    if (!write(storage, key, stored)) return false
    for (const slice of changed) {
      for (const id of dirty[slice]) written.set(`${slice}\n${id}`, { slice, id, at: Date.now() })
      dirty[slice].clear()
    }
    return true
  }
  const flushAlone = () => {
    timer = null
    if (!locks) return void flush()
    void locks.request(ONE_WRITER, { signal: AbortSignal.timeout(ALONE_WITHIN_MS) }, async () => {
      await soon()
      flush()
      await soon()
    }).catch(flush)
  }
  const onWritten = (event: Event) => {
    if ((event as StorageEvent).key !== key) return
    const stored = read(storage, key)
    for (const [name, { slice, id, at }] of written) {
      if (Date.now() - at > JUST_WRITTEN_MS) written.delete(name)
      else if (VALID[slice](last[slice][id]) && stored[slice]?.[id] === undefined) dirty[slice].add(id)
    }
    if (timer === null && SLICES.some(slice => dirty[slice].size)) timer = timers.set(flushAlone, delay)
  }
  const unsubscribe = store.subscribe(() => {
    const now = store.getState()
    let any = false
    for (const slice of SLICES) {
      const before = last[slice]
      const after = now[slice] ?? {}
      if (after === before) continue
      for (const id of new Set([...Object.keys(before), ...Object.keys(after)])) {
        if (before[id] === after[id]) continue
        dirty[slice].delete(id)
        dirty[slice].add(id)
        any = true
      }
      last[slice] = after
    }
    if (!any || timer !== null) return
    timer = timers.set(flushAlone, delay)
    if (!SLICES.some(slice => dirty[slice].size)) timer = null
  })
  const onHidden = () => { if (page.document?.visibilityState !== 'visible') flush() }
  page.addEventListener?.('pagehide', flush)
  page.addEventListener?.('visibilitychange', onHidden)
  page.addEventListener?.('storage', onWritten)
  const end = () => {
    if (timer !== null) timers.clear(timer)
    timer = null
    unsubscribe()
    page.removeEventListener?.('pagehide', flush)
    page.removeEventListener?.('visibilitychange', onHidden)
    page.removeEventListener?.('storage', onWritten)
    keepers.delete(end)
    flushers.delete(flush)
  }
  keepers.add(end)
  flushers.add(flush)
  return () => { flush(); end() }
}

export function browserStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}

export function endDrafts() {
  for (const end of [...keepers]) end()
}
