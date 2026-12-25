import { ONE_WRITER, OWN, PREFIX, keysOf } from './device.ts'
import { OWNERS, REST } from './owners.ts'
import type { TabLocks } from './tabs.ts'
import type { Data } from './records.ts'
import { SLICES, VALID, isData, keyOf, olderOf, printOf, read, readDraft, readDrafts } from './stored.ts'
import type { DraftStorage, Slice } from './stored.ts'

export { LEFT_MARK, PREFIX } from './device.ts'
export { VALID, readDraft, readDrafts } from './stored.ts'
export type { DraftStorage, Slice } from './stored.ts'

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
export const ownerOf = (key: string, owners: typeof OWNERS = OWNERS) => owners.find(([, words]) => words.some(word => key === word || key.startsWith(`${word}:`)))?.[0] ?? REST

const ALONE_WITHIN_MS = 1000
const soon = () => new Promise<void>(resolve => { setTimeout(resolve) })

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
