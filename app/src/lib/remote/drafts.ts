import type { Data } from './records.ts'
import { isData } from './records.ts'

type Slice = 'issueDrafts' | 'composerDrafts'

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
  addEventListener?(type: string, listener: () => void): void
  removeEventListener?(type: string, listener: () => void): void
}

const PREFIX = 'legan.drafts.'
const LIMIT = 50
const UNSENT = /^start:|:unsent$/

function newest(map: Data): Data {
  const entries = Object.entries(map)
  let extra = entries.filter(([id]) => !UNSENT.test(id)).length - LIMIT
  return Object.fromEntries(entries.filter(([id]) => UNSENT.test(id) || extra-- <= 0))
}

const VALID: Record<Slice, (v: unknown) => boolean> = {
  issueDrafts: v => isData(v) && typeof v['title'] === 'string' && typeof v['description'] === 'string' && Array.isArray(v['links']) && Array.isArray(v['subs']),
  composerDrafts: v => typeof v === 'string' && v.trim() !== '',
}
const SLICES = Object.keys(VALID) as Slice[]

function read(storage: DraftStorage, key: string): Stored {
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

function write(storage: DraftStorage, key: string, stored: Stored) {
  try {
    if (SLICES.some(slice => Object.keys(stored[slice] ?? {}).length)) storage.setItem(key, JSON.stringify(stored))
    else storage.removeItem(key)
  } catch {}
}

const keepers = new Set<() => void>()
const flushers = new Set<() => void>()
export const flushDrafts = () => { for (const flush of flushers) flush() }
export const storedDrafts = (storage: DraftStorage | null | undefined, account: string) => (storage ? read(storage, PREFIX + account).composerDrafts ?? {} : {}) as Record<string, string>
const TIMERS: DraftTimers = { set: (fn, ms) => setTimeout(fn, ms), clear: (id: ReturnType<typeof setTimeout>) => clearTimeout(id) }

export type KeepDraftsOptions = {
  store: DraftStore
  storage: DraftStorage | null | undefined
  account: string | null | undefined
  delay?: number
  timers?: DraftTimers
  page?: DraftPage
}

export function keepDrafts({ store, storage, account, delay = 300, timers = TIMERS, page = globalThis }: KeepDraftsOptions): () => void {
  if (!storage || !account) return () => {}
  const key = PREFIX + account
  const saved = read(storage, key)
  const current = store.getState()
  store.update(Object.fromEntries(SLICES.map(slice => [slice, { ...saved[slice], ...current[slice] }])))
  const last = Object.fromEntries(SLICES.map(slice => [slice, store.getState()[slice] ?? {}])) as Record<Slice, Data>
  const dirty = Object.fromEntries(SLICES.map(slice => [slice, new Set<string>()])) as Record<Slice, Set<string>>
  let timer: unknown = null
  const flush = () => {
    if (timer !== null) timers.clear(timer)
    timer = null
    const changed = SLICES.filter(slice => dirty[slice].size)
    if (!changed.length) return
    const stored = read(storage, key)
    for (const slice of changed) {
      const next = { ...stored[slice] }
      for (const id of dirty[slice]) {
        delete next[id]
        if (VALID[slice](last[slice][id])) next[id] = last[slice][id]
      }
      dirty[slice].clear()
      stored[slice] = newest(next)
    }
    write(storage, key, stored)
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
    timer = timers.set(flush, delay)
    if (!SLICES.some(slice => dirty[slice].size)) timer = null
  })
  const onHidden = () => { if (page.document?.visibilityState !== 'visible') flush() }
  page.addEventListener?.('pagehide', flush)
  page.addEventListener?.('visibilitychange', onHidden)
  const end = () => {
    if (timer !== null) timers.clear(timer)
    timer = null
    unsubscribe()
    page.removeEventListener?.('pagehide', flush)
    page.removeEventListener?.('visibilitychange', onHidden)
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

export function forgetDrafts(storage: Pick<Storage, 'length' | 'key' | 'removeItem'> | null | undefined) {
  for (const end of [...keepers]) end()
  try {
    if (!storage) return
    for (let i = storage.length - 1; i >= 0; i--) {
      const key = storage.key(i)
      if (key?.startsWith(PREFIX)) storage.removeItem(key)
    }
  } catch {}
}
