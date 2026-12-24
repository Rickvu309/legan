import { ONE_WRITER, OWN, PREFIX, keysOf } from './device.ts'
import type { TabLocks } from './tabs.ts'
import type { Data } from './records.ts'
import { isData } from './records.ts'

export { LEFT_MARK, PREFIX } from './device.ts'

export type Slice = 'issueDrafts' | 'composerDrafts'

type Stored = { [S in Slice]?: Data }

export type DraftStorage = Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem' | 'removeItem'>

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

export const TAKEN_PREFIX = 'legan.taken.'
export const OF_FACTORY = /^(?:factory(?:-chat)?|attempt):/

export const VALID: Record<Slice, (v: unknown) => boolean> = {
  issueDrafts: v => isData(v) && typeof v['title'] === 'string' && typeof v['description'] === 'string' && Array.isArray(v['links']) && Array.isArray(v['subs']),
  composerDrafts: v => typeof v === 'string' && v.trim() !== '',
}
const SLICES = Object.keys(VALID) as Slice[]
const ALONE_WITHIN_MS = 1000
const soon = () => new Promise<void>(resolve => { setTimeout(resolve) })

type Kept = Stored & { over?: unknown }

function read(storage: DraftStorage, key: string): Kept {
  let saved: unknown = null
  try {
    saved = JSON.parse(String(storage.getItem(key)))
  } catch {
    return {}
  }
  if (!saved || typeof saved !== 'object') return {}
  const all = saved as Data
  return { over: all['over'], ...Object.fromEntries(SLICES.map(slice => {
    const map = all[slice] && typeof all[slice] === 'object' ? all[slice] : {}
    return [slice, Object.fromEntries(Object.entries(map).filter(([, v]: [string, unknown]) => VALID[slice](v)))]
  })) }
}

const keyOf = (account: string, slice: Slice, id: string) => `${OWN}${account}.${slice}.${id}`

function printOf(value: unknown): string {
  const text = JSON.stringify(value)
  let [a, b] = [7, 11]
  for (let i = 0; i < text.length; i++) {
    a = Math.imul(a ^ text.charCodeAt(i), 2_654_435_761)
    b = Math.imul(b ^ text.charCodeAt(i), 1_597_334_677)
  }
  return `${text.length}.${a >>> 0}.${b >>> 0}`
}

const olderOf = (storage: DraftStorage, account: string): Stored => read(storage, PREFIX + account)

function latest(older: Stored, own: Kept, slice: Slice, id: string): unknown {
  const before = older[slice]?.[id]
  return before !== undefined && own.over !== printOf(before) ? before : own[slice]?.[id]
}

export const readDraft = (storage: DraftStorage, account: string, slice: Slice, id: string): unknown => latest(olderOf(storage, account), read(storage, keyOf(account, slice, id)), slice, id)

export function readDrafts(storage: DraftStorage, account: string): Record<Slice, Data> {
  const older = olderOf(storage, account)
  const all: Record<Slice, Data> = { issueDrafts: { ...older.issueDrafts }, composerDrafts: { ...older.composerDrafts } }
  for (const key of keysOf(storage)) for (const slice of SLICES) {
    const prefix = keyOf(account, slice, '')
    if (!key.startsWith(prefix)) continue
    const id = key.slice(prefix.length)
    const value = latest(older, read(storage, key), slice, id)
    if (value === undefined) delete all[slice][id]
    else all[slice][id] = value
  }
  return all
}

const COMMENTED: Record<string, string> = { requirement: 'requirements', blueprint: 'blueprints', workOrder: 'workOrders', testCase: 'testCases', testRun: 'testRuns', feedback: 'feedback', theme: 'feedbackThemes' }

export function draftedOn(key: string): [collection: string, id: string] | null {
  const [first, second = '', third = '', id = ''] = key.split(':')
  if (first === 'comment' && second) return ['issues', second]
  if (first !== 'factory' || !id) return null
  if (second === 'edit') return Object.values(COMMENTED).includes(third) ? [third, id] : null
  const collection = second === 'comment' ? COMMENTED[third] : undefined
  return collection ? [collection, id] : null
}

const isFull = (error: unknown): boolean => /quota/i.test(String((error as { name?: unknown } | null)?.name))

export function writeDraft(storage: DraftStorage, account: string, slice: Slice, id: string, value: unknown, older = olderOf(storage, account)): boolean | 'full' {
  const key = keyOf(account, slice, id)
  const before = older[slice]?.[id]
  const over = before === undefined ? {} : { over: printOf(before) }
  try {
    if (VALID[slice](value)) storage.setItem(key, JSON.stringify({ [slice]: { [id]: value }, ...over }))
    else if (before === undefined) storage.removeItem(key)
    else storage.setItem(key, JSON.stringify(over))
    return true
  } catch (error) {
    return isFull(error) && 'full'
  }
}

function moveOlderNotes(storage: DraftStorage, account: string): void {
  const all = keysOf(storage).filter(key => key.startsWith(`${TAKEN_PREFIX}${account}@`))
  for (const key of all.filter(key => !key.includes('\n'))) {
    let notes: unknown = null
    try {
      notes = JSON.parse(String(storage.getItem(key)))
    } catch {}
    for (const [place, print] of Object.entries(isData(notes) ? notes : {})) if (storage.getItem(`${key}\n${place}`) === null) storage.setItem(`${key}\n${place}`, JSON.stringify(print))
    storage.removeItem(key)
  }
  for (const key of all) if (storage.getItem(key) === 'null') storage.removeItem(key)
}

export function moveOlder(storage: DraftStorage, account: string): void {
  moveOlderNotes(storage, account)
  const older = olderOf(storage, account)
  if (storage.getItem(PREFIX + account) === null) {
    for (const key of keysOf(storage)) if (key.startsWith(`${OWN}${account}.`) && SLICES.every(slice => !Object.keys(read(storage, key)[slice] ?? {}).length)) storage.removeItem(key)
    return
  }
  for (const slice of SLICES) for (const id of Object.keys(older[slice] ?? {})) if (writeDraft(storage, account, slice, id, readDraft(storage, account, slice, id), older) !== true) return
  storage.removeItem(PREFIX + account)
}

const keepers = new Set<() => void>()
const flushers = new Set<() => boolean>()
export const flushDrafts = (): boolean => [...flushers].map(flush => flush()).every(Boolean)
export const storedDrafts = (storage: DraftStorage | null | undefined, account: string) => (storage ? readDrafts(storage, account).composerDrafts : {}) as Record<string, string>
const TIMERS: DraftTimers = { set: (fn, ms) => setTimeout(fn, ms), clear: (id: ReturnType<typeof setTimeout>) => clearTimeout(id) }

export type KeepDraftsOptions = {
  store: DraftStore
  storage: DraftStorage | null | undefined
  account: string | null | undefined
  delay?: number
  timers?: DraftTimers
  locks?: TabLocks | null
  page?: DraftPage
  useless?: (key: string) => boolean
  onFull?: () => void
}

export function keepDrafts({ store, storage, account, delay = 300, timers = TIMERS, locks = null, page = globalThis, useless = () => false, onFull = () => {} }: KeepDraftsOptions): () => void {
  if (!storage || !account) return () => {}
  const saved = readDrafts(storage, account)
  const current = store.getState()
  store.update(Object.fromEntries(SLICES.map(slice => [slice, { ...saved[slice], ...current[slice] }])))
  const last = Object.fromEntries(SLICES.map(slice => [slice, store.getState()[slice] ?? {}])) as Record<Slice, Data>
  const dirty = Object.fromEntries(SLICES.map(slice => [slice, new Set<string>()])) as Record<Slice, Set<string>>
  let timer: unknown = null
  let told = false
  const dropUseless = () => {
    const drafts = Object.keys(readDrafts(storage, account).composerDrafts).filter(useless)
    for (const id of drafts) writeDraft(storage, account, 'composerDrafts', id, undefined)
    return drafts.length > 0
  }
  const flush = () => {
    if (timer !== null) timers.clear(timer)
    timer = null
    if (!SLICES.some(slice => dirty[slice].size)) return true
    const older = olderOf(storage, account)
    const put = () => {
      let done: boolean | 'full' = true
      const all = SLICES.flatMap(slice => [...dirty[slice]].map(id => ({ slice, id, gone: !VALID[slice](last[slice][id]) })))
      for (const { slice, id } of all.sort((a, b) => Number(b.gone) - Number(a.gone))) {
        const stored = writeDraft(storage, account, slice, id, last[slice][id], older)
        if (stored === true) dirty[slice].delete(id)
        else if (done !== 'full') done = stored
      }
      return done
    }
    const first = put()
    const done = first === 'full' && dropUseless() ? put() : first
    if (done === 'full' && !told) onFull()
    told = done === 'full'
    return done === true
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

export function endDrafts() {
  for (const end of [...keepers]) end()
}
