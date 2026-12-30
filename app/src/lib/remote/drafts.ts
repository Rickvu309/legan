import type { AppState } from '../store.ts'
import { draftFiles, removedFiles } from './draftFiles.ts'
import { ONE_WRITER, PREFIX, keysOf } from './device.ts'
import { OWNERS, REST } from './owners.ts'
import type { TabLocks } from './tabs.ts'
import type { Data } from './records.ts'
import { SLICES, VALID, asideOf, isData, isFull, isPastMost, isUnread, keyOf, olderOf, printOf, putText, rawOlder, read, readDraft, readDrafts, unreadOwn } from './stored.ts'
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
const SHOWN_WHEN_GONE = 'factory:edit:'
const soon = () => new Promise<void>(resolve => { setTimeout(resolve) })

const COMMENTED: Record<string, string> = { requirement: 'requirements', blueprint: 'blueprints', workOrder: 'workOrders', testCase: 'testCases', testRun: 'testRuns', feedback: 'feedback', theme: 'feedbackThemes' }

export function draftedOn(key: string): [collection: string, id: string] | null {
  const [first, second = '', third = '', id = ''] = key.split(':')
  if (first === 'activity' && (second === 'comment' || second === 'update') && id && (third === 'project' || third === 'initiative')) return [third + 's', id]
  if (first === 'comment' && second) return ['issues', second]
  if (first !== 'factory' || !id) return null
  if (second === 'edit') return Object.values(COMMENTED).includes(third) ? [third, id] : null
  const collection = second === 'comment' ? COMMENTED[third] : undefined
  return collection ? [collection, id] : null
}

const parsed = (text: string | null): unknown => {
  try {
    return JSON.parse(text ?? 'null')
  } catch {
    return null
  }
}

export const hasAside = (storage: DraftStorage, account: string): boolean => keysOf(storage).some(key => key.startsWith(asideOf(account)))

function setBeside(storage: DraftStorage, account: string, slice: Slice, id: string, text: string, instead: string): string | null {
  const key = `${asideOf(account)}${printOf(text)}.${slice}.${id}`
  if (storage.getItem(key) !== null) return null
  putText(storage, account, key, text, instead)
  return key
}

function putOlder(storage: DraftStorage, account: string, older: Data): void {
  const text = JSON.stringify(older)
  if (!Object.keys(older).length) storage.removeItem(PREFIX + account)
  else if (text !== storage.getItem(PREFIX + account)) storage.setItem(PREFIX + account, text)
}

function moveUnreadOlder(storage: DraftStorage, account: string, slice: Slice, id: string): void {
  const all = rawOlder(storage, account)
  const map = all[slice]
  if (!isData(map) || !isUnread(slice, map[id])) return
  setBeside(storage, account, slice, id, JSON.stringify({ [slice]: { [id]: map[id] } }), PREFIX + account)
  putOlder(storage, account, { ...all, [slice]: Object.fromEntries(Object.entries(map).filter(([name]) => name !== id)) })
}

function unreadIn(older: Data): Data {
  return Object.fromEntries(Object.entries(older).flatMap(([slice, map]) => {
    if (map === null) return []
    if (!SLICES.includes(slice as Slice) || !isData(map)) return [[slice, map]]
    const left = Object.entries(map).filter(([, value]) => isUnread(slice, value))
    return left.length ? [[slice, Object.fromEntries(left)]] : []
  }))
}

function dropSpent(storage: DraftStorage, account: string): void {
  for (const slice of SLICES) for (const key of keysOf(storage)) {
    const prefix = keyOf(account, slice, '')
    if (!key.startsWith(prefix)) continue
    const id = key.slice(prefix.length)
    if (unreadOwn(storage, account, slice, id) === null && read(storage, key)[slice]?.[id] === undefined && !removedFiles(storage, key).length) storage.removeItem(key)
  }
}

type Written = boolean | 'full' | 'most'

export function writeDraft(storage: DraftStorage, account: string, slice: Slice, id: string, value: unknown, older = olderOf(storage, account), moving: string | null = null, marks: string[] = []): Written {
  const key = keyOf(account, slice, id)
  const before = older[slice]?.[id]
  const over = before === undefined ? {} : { over: printOf(before) }
  const unread = unreadOwn(storage, account, slice, id)
  let beside: string | null = null
  try {
    if (!VALID[slice](value) && before === undefined && !marks.length) {
      if (unread === null) storage.removeItem(key)
      return true
    }
    if (unread !== null) beside = setBeside(storage, account, slice, id, unread, key)
    if (VALID[slice](value) || marks.length) {
      moveUnreadOlder(storage, account, slice, id)
      putText(storage, account, key, JSON.stringify({ [slice]: { [id]: value, ...(marks.length && { removedFiles: marks }) }, ...over }), moving)
    } else putText(storage, account, key, JSON.stringify(over), moving)
    return true
  } catch (error) {
    if (beside !== null) storage.removeItem(beside)
    return isPastMost(error) ? 'most' : isFull(error) && 'full'
  }
}

function moveOlderNotes(storage: DraftStorage, account: string): void {
  const all = keysOf(storage).filter(key => key.startsWith(`${TAKEN_PREFIX}${account}@`))
  for (const key of all.filter(key => !key.includes('\n'))) {
    const notes = parsed(storage.getItem(key))
    for (const [place, print] of Object.entries(isData(notes) ? notes : {})) if (storage.getItem(`${key}\n${place}`) === null) storage.setItem(`${key}\n${place}`, JSON.stringify(print))
    storage.removeItem(key)
  }
  for (const key of all) if (storage.getItem(key) === 'null') storage.removeItem(key)
}

export function moveOlder(storage: DraftStorage, account: string): void {
  moveOlderNotes(storage, account)
  const older = olderOf(storage, account)
  if (SLICES.every(slice => !Object.keys(older[slice] ?? {}).length)) {
    dropSpent(storage, account)
    if (isData(parsed(storage.getItem(PREFIX + account)))) putOlder(storage, account, unreadIn(rawOlder(storage, account)))
    return
  }
  for (const slice of SLICES) for (const id of Object.keys(older[slice] ?? {})) if (writeDraft(storage, account, slice, id, readDraft(storage, account, slice, id), older, PREFIX + account) !== true) return
  putOlder(storage, account, unreadIn(rawOlder(storage, account)))
}

const keepers = new Set<() => void>()
const flushers = new Set<() => boolean>()
export const flushDrafts = (): boolean => [...flushers].map(flush => flush()).every(Boolean)
export const storedDrafts = (storage: DraftStorage | null | undefined, account: string) => (storage ? readDrafts(storage, account) : Object.fromEntries(SLICES.map(slice => [slice, {}]))) as Pick<AppState, 'issueDrafts' | 'composerDrafts'>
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
  const attachments = draftFiles(storage, account)
  const dirty = Object.fromEntries(SLICES.map(slice => [slice, new Set<string>()])) as Record<Slice, Set<string>>
  let timer: unknown = null
  let told = false
  const makeRoom = (put: () => Written): Written => {
    const drafts = Object.entries(readDrafts(storage, account).composerDrafts).filter(([id]) => useless(id))
    const shown = drafts.filter(([id]) => id.startsWith(SHOWN_WHEN_GONE))
    const others = drafts.filter(one => !shown.includes(one))
    for (const [id] of others) writeDraft(storage, account, 'composerDrafts', id, undefined)
    let done: Written = others.length ? put() : 'full'
    const removed: typeof shown = []
    for (const one of shown) {
      if (done !== 'full') return done
      writeDraft(storage, account, 'composerDrafts', one[0], undefined)
      removed.push(one)
      done = put()
    }
    if (done !== 'full') return done
    const kept = readDrafts(storage, account).composerDrafts
    for (const [id, text] of removed) if (!(id in kept)) writeDraft(storage, account, 'composerDrafts', id, text)
    return done
  }
  const flush = () => {
    if (timer !== null) timers.clear(timer)
    timer = null
    if (!SLICES.some(slice => dirty[slice].size)) return true
    const older = olderOf(storage, account)
    attachments.prepare()
    const put = () => {
      let done: Written = true
      const all = SLICES.flatMap(slice => [...dirty[slice]].map(id => ({ slice, id, gone: !VALID[slice](last[slice][id]) })))
      for (const { slice, id } of all.sort((a, b) => Number(b.gone) - Number(a.gone))) {
        const marks: string[] = []
        const value = slice === 'composerDrafts' ? attachments.merge(id, last[slice][id], marks) : last[slice][id]
        const stored = writeDraft(storage, account, slice, id, value, older, null, marks)
        if (stored === true) {
          dirty[slice].delete(id)
          if (slice === 'composerDrafts') attachments.saved(id)
        } else if (done !== 'full' && (stored || done !== 'most')) done = stored
      }
      return done
    }
    const first = put()
    const done = first === 'full' ? makeRoom(put) : first
    const full = done === 'full' || done === 'most'
    if (full && !told) onFull()
    told = full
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
        if (slice === 'composerDrafts') attachments.change(id, before[id], after)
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
