import type { Doc, SyncedKey } from '../../../../shared/index.ts'
import type { Derived } from './keys.ts'
import { RUN_READS } from './runReads.ts'
import type { Edit, Keeper, NewNumber, Queue } from './kept.ts'
import { accessOf } from '../access/access.ts'
import { overtaken } from './access.ts'
import { ALONGSIDE, ASKED, ASKED_ON_PAGE, DERIVED, FOLDS, JOINED, MIRRORS, NEVER_ASKED, ORDER, STRICT, SYNCED, TOGETHER, VALUES } from './keys.ts'
import type { TakenOut } from './takenOut.ts'
import { reconnectDelay } from './reconnect.ts'
import type { Change, Data, ServerRecord } from './records.ts'
import { isData, waitingAs } from './stored.ts'
import { assemble, backfill, changes, keyOf, project, rk, same } from './records.ts'
import { refusedForNow } from './api.ts'
import { closedOf, copyHeaders } from './cache.ts'
import { fingerprint, isLong } from './fingerprint.ts'
import { changedList, doesNothing, entriesOf, fieldsAfter, isList, listChange, saidIn, withoutGone } from './lists.ts'
import type { ListChange } from './lists.ts'
import { beforeItsIssue, isNewIssue, namedIn } from './newIssues.ts'

export type SyncStatus = 'starting' | 'connecting' | 'live' | 'offline' | 'signed-out' | 'stopped'

export type ClientStore = {
  getState(): Data
  update(patch: Data): void
  subscribe(listener: () => void): () => void
}

export type SyncResponse = { status: number; ok: boolean; json(): Promise<unknown> }

export type SyncFetch = (url: string, init: RequestInit) => Promise<SyncResponse>

export type StreamEvent = { data: string }

export type StreamSource = {
  addEventListener(type: string, listener: (event: StreamEvent) => void): void
  close(): void
  onerror: ((event: Event) => void) | null
}

export type StreamSourceClass = new (url: string, init: { withCredentials: boolean }) => StreamSource

type Cursor = number | string

export type Snapshot<T extends Cursor = number> = { seq: T; isShared?: true; records: ServerRecord[]; numbers?: Record<string, number>; closed?: string[] }

export type SnapshotStore = {
  read(): Promise<unknown>
  write(snap: Snapshot): unknown
  clear?(): unknown
}

export type PrefetchedSnapshot = Promise<{ res: SyncResponse; seq: number; closed?: string[] }>

export type ClientOptions = {
  store: ClientStore
  fetch: SyncFetch
  EventSource: StreamSourceClass
  base?: string
  defaults?: () => Data
  shownWithout?: Data
  staysHere?: (change: { collection: string; id: string }) => boolean
  takenOut?: TakenOut | null
  sleep?: (ms: number) => unknown
  random?: () => number
  log?: (event: string, fields: Data) => void
  snapshot?: PrefetchedSnapshot | null
  cache?: SnapshotStore | null
  draftOwner?: string
  shared?: boolean | undefined
  onShared?: () => void
  before?: (() => Promise<unknown>) | null
  now?: () => number
  every?: (fn: () => void, ms: number) => () => void
  online?: (fn: () => void) => () => void
  visible?: (fn: () => void) => () => void
  acted?: (fn: () => void) => () => void
  later?: (fn: () => void, ms: number) => () => void
}

export type Mutation = Change & { mutationId: string; baseRev?: number; from?: Data; fromLong?: Record<string, string>; undoes?: Record<string, string> }

export type Outcome =
  | { status: 'applied'; record: ServerRecord; seq?: number }
  | { status: 'conflict'; record?: ServerRecord | null }
  | { status: 'refused'; record?: ServerRecord | null; reason?: string; message?: string }

export type RefusedInfo = { message?: string | undefined; quiet?: boolean; told?: boolean }

export type MutationResult = ({ mutationId: string } & Outcome) | { mutationId: string; status: 'duplicate'; first: Outcome }

export type MutationAnswer = { results: MutationResult[] }

export type StreamChange<T extends Cursor = number> = ServerRecord & { seq: T; mutationId: string }

export type Conflict = { key: SyncedKey; collection: string; id: string; mine: Mutation; server: ServerRecord | null }

export type HeldCopy = { hold: number; fields: Data; baseRev: number; data: Data | null; base: Data; passed: boolean }

type Intent = Record<string, { from: unknown; to: unknown }>

export type PendingEntry = { m: Mutation; rk: string; key: SyncedKey; quiet: boolean; sent: boolean; parked: boolean; tries: number; rebuild?: Intent; list?: ListEntry; again?: boolean; made?: { over: Data | null; at: number }; apart?: Record<string, string>; cut?: { data: Data; rev: number }; back?: boolean; instead?: boolean }

export type ListEntry = { id: string; turn: number; did: ListChange; rests?: boolean; part?: { fields: readonly string[]; issue: string; rev: number } }

type Undo = { change: Change; baseRev?: number; instead?: string }

type HeldEntry = { collection: string; id: string; fields: Data; hold: number; base: Data; madeOn: number; unchecked?: boolean; restored?: boolean; passed?: boolean; returned?: boolean; asked?: PendingEntry | undefined }

type UndoneEntry = HeldEntry & { pings: number }

type SentText = { fields: Data; baseRev: number; hold: number | null; seen: number; moved?: boolean }

type Pin = { base: Data; madeOn: number; saw: number; armed?: boolean }

type RevWaiter = { collection: string; id: string; rev: number; resolve: () => void }

type Timer = { promise: Promise<unknown>; cancel: () => void }

type DerivedInput = Parameters<Derived['value']>[0]

type RowEdit = { key: SyncedKey; before: Data; after: Data; own?: boolean }

type Ended = MutationAnswer | typeof STOPPED | typeof SIGNED_OUT

export type EnqueueOptions = { quiet?: boolean; baseRev?: number; prior?: Data | undefined; shown?: Data | null | undefined }

const BATCH = 100
const REQUEST_BYTES = 4_000_000
const SPLIT_ON: readonly number[] = [400, 413, 422]
const CLOSING_BYTES = 30_000
const REBUILDS = 3
const REJOINS = 20
const READ_WITHIN = 20_000
const READ_LIMIT = 600_000

const bytesOf = (text: string): number => new TextEncoder().encode(text).length

const GONE: readonly string[] = ['deleted', 'not_found']
const OUTCOMES: readonly string[] = ['applied', 'conflict', 'refused']
const STOPPED = Symbol('stopped')
const SIGNED_OUT = Symbol('signed out')
const syncedKeys = (): SyncedKey[] => Object.keys(SYNCED) as SyncedKey[]
const aborter = (): AbortController | null => (typeof AbortController === 'function' ? new AbortController() : null)

function laterTimer(fn: () => void, ms: number): () => void {
  const timer = setTimeout(fn, ms)
  timer.unref?.()
  return () => clearTimeout(timer)
}

const MAX_BACKOFF = 30_000
const OWN_LIMIT = 2000
const CACHE_DELAY = 1500
const MAX_TIMER = 2 ** 31 - 1
const SILENT_MS = 45_000
const BEAT_SLACK_MS = 2000
const CAUGHT_UP_MS = 15_000
const WATCH_MS = 2000
const ACT_GAP_MS = 1000
const SESSION_WITHIN_MS = 5000

function everyInterval(fn: () => void, ms: number): () => void {
  const timer = setInterval(fn, ms)
  timer.unref?.()
  return () => clearInterval(timer)
}

function onVisible(fn: () => void): () => void {
  const page = globalThis.document
  if (!page?.addEventListener) return () => {}
  const check = () => page.visibilityState === 'visible' && fn()
  page.addEventListener('visibilitychange', check)
  return () => page.removeEventListener('visibilitychange', check)
}

function onOnline(fn: () => void) {
  const page = globalThis.window
  page?.addEventListener?.('online', fn)
  return () => page?.removeEventListener?.('online', fn)
}

function onActed(fn: () => void) {
  const page = globalThis.window
  const acts = ['pointerdown', 'keydown']
  for (const act of acts) page?.addEventListener?.(act, fn, { capture: true, passive: true })
  return () => { for (const act of acts) page?.removeEventListener?.(act, fn, { capture: true }) }
}

export function retryWait(online = onOnline) {
  const listeners = new Set<() => void>()
  const now = () => {
    for (const off of listeners) off()
    listeners.clear()
  }
  return {
    now,
    stop: now,
    async until(timer: Timer) {
      let off!: () => void
      const connected = new Promise<void>(resolve => {
        const remove = online(resolve)
        off = () => {
          remove()
          resolve()
        }
      })
      listeners.add(off)
      try {
        await Promise.race([timer.promise, connected])
      } finally {
        if (listeners.delete(off)) off()
        timer.cancel()
      }
    },
  }
}

export function createClient({ store, fetch, EventSource, base = '/api', defaults = () => ({}), shownWithout = {}, staysHere = () => false, takenOut = null, sleep, random = Math.random, log = () => {}, snapshot = null, cache = null, draftOwner, shared = false, onShared, before = null, now = Date.now, every = everyInterval, visible = onVisible, online, acted = onActed, later = laterTimer }: ClientOptions) {
  const server = new Map<string, ServerRecord>()
  const pending: PendingEntry[] = []
  const pendingByRk = new Map<string, PendingEntry[]>()
  const pendingIds = new Set<string>()
  const echoed = new Map<string, ServerRecord>()
  const own = new Set<string>()
  const settledOwn = new Set<string>()
  const byKey = new Map<SyncedKey, Set<string>>()
  const shadow: Data = {}
  const conflictHandlers = new Map<string, (conflict: Conflict) => void>()
  const unresolved: Conflict[] = []
  const statusListeners = new Set<(status: SyncStatus) => void>()
  const recordListeners = new Map<string, Set<() => void>>()
  const idleWaiters = new Set<() => void>()
  const revWaiters = new Set<RevWaiter>()
  const unsaved = new Map<string, { collection: string; id: string }>()
  const refusedListeners = new Set<(m: Mutation, reason: string | undefined, info: RefusedInfo) => void>()
  const landings = new Map<PendingEntry, Set<(applied: boolean) => void>>()
  const held = new Map<string, HeldEntry>()
  const undone = new Map<string, UndoneEntry>()
  const pins = new Map<string, Pin>()
  const unsettled = new Map<string, Set<SentText>>()
  const checkWaiters = new Set<() => void>()
  let checked = false
  let holds = 0
  const heldListeners = new Set<(collection: string, id: string, edited: boolean) => void>()
  const queueListeners = new Set<(change?: { added?: PendingEntry; dropped?: PendingEntry }) => void>()
  const edits: Edit[] = []
  let keeper: Keeper | null = null
  const turnedAway = new Map<PendingEntry, Outcome>()
  const unheard: ((made: Keeper) => void)[] = []
  let cursor: Cursor = 0
  let status: SyncStatus = 'starting'
  let transport: SyncStatus = 'starting'
  let signedOut = false
  let notifying = false
  let stopped = false
  let sending = false
  let source: StreamSource | null = null
  let streaming = false
  let heardAt = 0
  let silentMs = SILENT_MS
  let settlePings = 1
  let actedAt = 0
  let unwatch: (() => void) | null = null
  let streamFailures = 0
  let reconnectNow: (() => void) | null = null
  let unreachable = false
  let unsubscribe: (() => void) | null = null
  let dirty = new Set<SyncedKey>()
  let rebuildQueued = false
  const currentRows = new Set<string>()
  const editedRows = new Set<string>()
  let rowEdit: RowEdit | undefined
  let prefetched = snapshot
  const outlives = new Set<string>()
  let resting: PendingEntry[] | null = null
  const deletedHere = new Map<string, Data | null>()
  const lastStored = new Map<string, ServerRecord>()
  let complete = false
  let numbers: Record<string, number> = {}
  let counted = false
  let closed: string[] = []
  let cacheTimer: ReturnType<typeof setTimeout> | null = null
  let derivedTimer: ReturnType<typeof setTimeout> | undefined
  let derivedAt: number | null = null
  const derivedInputs = new Map<Derived['from'], unknown>()
  let derivedChecked = 0

  const retry = retryWait(online)
  const wait = sleep ?? ((ms: number) => new Promise(resolve => setTimeout(resolve, ms)))
  const pause = (ms: number): Timer => {
    let cancel: (() => void) | null = null
    const promise = new Promise<void>(resolve => {
      cancel = later(resolve, ms)
    })
    return { promise, cancel: () => cancel?.() }
  }
  const waitForRetry = (ms: number, sooner?: Promise<void>) => {
    const timer = sleep ? { promise: Promise.resolve(sleep(ms)), cancel() {} } : pause(ms)
    return retry.until(sooner ? { ...timer, promise: Promise.race([timer.promise, sooner]) } : timer)
  }
  let atOnce = BATCH
  let overdue = 0
  const asking = new Set<(value: Ended) => void>()
  const backoff = (attempt: number) => Math.min(MAX_BACKOFF, 500 * 2 ** attempt) * (0.75 + random() * 0.5)
  const listId = ({ id, turn }: ListEntry) => (turn ? `${id}.${turn}` : id)
  const mutationId = () => `m-${Date.now().toString(36)}-${Array.from(crypto.getRandomValues(new Uint8Array(12)), b => (b % 36).toString(36)).join('')}`

  function reached(answered: boolean) {
    if (unreachable === !answered) return
    unreachable = !answered
    for (const fn of queueListeners) fn({})
  }

  function shown(): SyncStatus {
    if (stopped) return 'stopped'
    if (signedOut) return 'signed-out'
    if (overdue) return 'offline'
    return transport
  }

  function show() {
    const next = shown()
    if (status === next) return
    status = next
    store.update({ remote: { status: next } })
    if (notifying) return
    notifying = true
    try {
      let told: SyncStatus | null = null
      while (told !== status) {
        told = status
        for (const fn of [...statusListeners]) {
          try {
            fn(told)
          } catch {
            log('remote.listener_failed', { status: told })
          }
        }
      }
    } finally {
      notifying = false
    }
  }

  function setStatus(next: SyncStatus) {
    if (next === 'signed-out') {
      signedOut = true
      for (const end of [...asking]) end(SIGNED_OUT)
    } else transport = next
    show()
  }

  function index(key: SyncedKey, k: string) {
    let set = byKey.get(key)
    if (!set) byKey.set(key, (set = new Set()))
    set.add(k)
  }

  function raiseNumbers(more: Record<string, number> = {}) {
    const higher = Object.entries(more).filter(([key, last]) => last > (numbers[key] ?? 0))
    if (!higher.length) return
    numbers = { ...numbers, ...Object.fromEntries(higher) }
    store.update({ issueNumbers: numbers })
  }

  function invalidateRows(key: SyncedKey) {
    currentRows.delete(key)
    editedRows.delete(key)
    if (rowEdit?.key === key) rowEdit = undefined
  }

  function setServer(record: ServerRecord) {
    const k = rk(record.collection, record.id)
    const current = server.get(k)
    if (current && current.rev > record.rev) {
      if (current.deleted && !record.deleted && deletedHere.has(k) && record.rev > (lastStored.get(k)?.rev ?? 0)) lastStored.set(k, record)
      return false
    }
    if (!record.deleted) lastStored.delete(k)
    else if (current && !current.deleted && deletedHere.has(k)) lastStored.set(k, current)
    server.set(k, record)
    const numbered = record.deleted && record.collection === 'issues' && /^(.+)-(\d+)$/.exec(record.id)
    if (numbered) raiseNumbers({ [numbered[1]!]: Number(numbered[2]) })
    const key = keyOf(record.collection, record.id)
    if (key) {
      invalidateRows(key)
      index(key, k)
    }
    learn(k, record)
    for (const fn of recordListeners.get(k) ?? []) fn()
    return true
  }

  function addPending(entry: PendingEntry) {
    pending.push(entry)
    pendingIds.add(entry.m.mutationId)
    settledOwn.delete(entry.m.mutationId)
    const list = pendingByRk.get(entry.rk)
    if (list) list.push(entry)
    else pendingByRk.set(entry.rk, [entry])
    for (const fn of queueListeners) fn({ added: entry })
  }

  function dropPending(entry: PendingEntry, applied = false, undoneHere = false) {
    const at = pending.indexOf(entry)
    if (at < 0) return
    pending.splice(at, 1)
    const echo = echoed.get(entry.m.mutationId)
    const saved = applied || !!echo || undoneHere
    if (saved && !undoneHere && readByRuns(entry)) unsaved.delete(entry.rk)
    else if (!saved && !entry.quiet && !landings.has(entry) && readByRuns(entry)) unsaved.set(entry.rk, { collection: entry.m.collection, id: entry.m.id })
    for (const land of landings.get(entry) ?? []) land(saved)
    landings.delete(entry)
    pendingIds.delete(entry.m.mutationId)
    settleOwn(entry.m.mutationId)
    if (echo) {
      echoed.delete(entry.m.mutationId)
      if (!applied) setServer(echo)
      saveCache()
    }
    const list = pendingByRk.get(entry.rk)
    if (list) {
      const i = list.indexOf(entry)
      if (i >= 0) list.splice(i, 1)
      if (!list.length) pendingByRk.delete(entry.rk)
    }
    for (const fn of queueListeners) fn({ dropped: entry })
  }

  function trimOwn() {
    while (own.size > OWN_LIMIT && settledOwn.size > 0) {
      const old = settledOwn.values().next().value!
      settledOwn.delete(old)
      if (!pendingIds.has(old)) own.delete(old)
    }
  }

  function settleOwn(id: string) {
    if (!own.has(id)) return
    settledOwn.add(id)
    trimOwn()
  }

  function remember(id: string) {
    own.add(id)
    settledOwn.delete(id)
    trimOwn()
    if (!pendingIds.has(id)) settledOwn.add(id)
  }

  function setCursor(seq: Cursor) {
    if (typeof seq === 'string' && typeof cursor === 'number' && cache) {
      if (cacheTimer) clearTimeout(cacheTimer)
      cacheTimer = null
      void Promise.resolve(cache.clear?.()).catch(() => {})
    }
    cursor = seq
  }

  function observeSharing(snapshot: { isShared?: true }) {
    if (shared || snapshot.isShared !== true) return
    shared = true
    onShared?.()
  }

  function saveCache() {
    if (!cache || stopped || typeof cursor === 'string') return
    if (cacheTimer) clearTimeout(cacheTimer)
    cacheTimer = setTimeout(() => {
      cacheTimer = null
      if (stopped || echoed.size || typeof cursor === 'string') return
      void Promise.resolve(cache.write({ seq: cursor, ...(shared && { isShared: true as const }), records: [...server.values()], ...(counted && { numbers }), ...(closed.length && { closed }) })).catch(() => {})
    }, CACHE_DELAY)
  }

  function view(k: string): Data | null {
    const data = pendingView(k)
    const mine = held.get(k)
    return data && mine ? { ...data, ...mine.fields } : data
  }

  function pendingView(k: string, until: PendingEntry | null = null): Data | null {
    const current = server.get(k)
    let data: Data | null = current && !current.deleted ? current.data : null
    for (const e of pendingByRk.get(k) ?? []) {
      if (e === until) break
      if (e.apart?.[e.m.id]) continue
      if (e.list) data = joined(e, e.list, data, e.list.did)
      else if (e.m.op === 'put') data = e.m.data
      else if (e.m.op === 'patch') data = data ? { ...data, ...e.m.data } : data
      else data = null
    }
    return data
  }

  function joined({ m }: PendingEntry, { part }: ListEntry, data: Data | null, did: ListChange): Data | null {
    if (!part) return { value: changedList(entriesOf(data), did) }
    return data && { ...data, ...fieldsAfter(data, m.id, did, part.fields) }
  }

  let memberRevisions = new Map<string, number>()

  function valueOf(key: SyncedKey) {
    const entries = []
    for (const k of byKey.get(key) ?? []) {
      const data = view(k)
      if (data === null) continue
      const [collection, id] = k.split('\u0000')
      entries.push({ collection: collection!, id: id!, data })
    }
    const current = store.getState()[key]
    if (key === 'people') {
      const revisions = new Map(entries.filter(e => e.collection === 'people').map(e => [e.id, revOf('people', e.id)]))
      const unchanged = Array.isArray(current) ? current.filter((p: unknown) => {
        const id = isData(p) && p['id']
        return typeof id === 'string' && memberRevisions.get(id) === revisions.get(id)
      }) : []
      memberRevisions = revisions
      return assemble(key, entries, unchanged)
    }
    return assemble(key, entries, current) ?? shownWithout[key]
  }

  const waitsIn = (key: SyncedKey): boolean => pending.some(entry => entry.key === key) || [...held.keys()].some(k => k.startsWith(rk(key, '')))

  function updatedRows(key: SyncedKey, current: unknown) {
    if (rowEdit?.key !== key || waitsIn(key) || current !== shadow[key] || !Array.isArray(current)) return null
    const { before, after } = rowEdit
    const rows = current as Data[]
    const at = rows.indexOf(before)
    if (at < 0 || rows.some((row, i) => i !== at && String(row['id']) === before['id'])) return null
    if (same(before, after)) return rows
    const next = rows.slice()
    next[at] = after
    return next
  }

  function rebuild(keys: Iterable<SyncedKey>) {
    const state = store.getState()
    const next: Data = {}
    let any = false
    for (const key of keys) {
      const current = state[key]
      const updated = updatedRows(key, current)
      const value = updated ?? valueOf(key)
      if (key === 'issues' || key === 'documents') {
        const rows = updated && rowEdit?.own ? editedRows : currentRows
        invalidateRows(key)
        if (!waitsIn(key)) rows.add(key)
      }
      const unchanged = SYNCED[key] === 'records'
        ? Array.isArray(current) && current.length === (value as unknown[]).length && current.every((x, i) => x === (value as unknown[])[i])
        : SYNCED[key] === 'map'
          ? current && typeof current === 'object' && Object.keys(current).length === Object.keys(value as Data).length && Object.entries(value as Data).every(([k, v]) => (current as Data)[k] === v || same((current as Data)[k], v))
          : same(current, value)
      if (unchanged) {
        shadow[key] = current
        continue
      }
      next[key] = value
      shadow[key] = value
      any = true
    }
    for (const [key, rule] of Object.entries(DERIVED)) {
      if (!(rule.from in next)) continue
      const value = rule.value(next[rule.from] as DerivedInput)
      if (!same(state[key], value)) next[key] = value
    }
    if (any) store.update(next)
    wake()
  }

  function refreshDerived() {
    const state = store.getState()
    const next: Data = {}
    for (const [key, rule] of Object.entries(DERIVED)) {
      const value = rule.value((state[rule.from] ?? []) as DerivedInput)
      if (!same(state[key], value)) next[key] = value
    }
    if (Object.keys(next).length) store.update(next)
  }

  function scheduleDerived() {
    const state = store.getState()
    const rules = Object.values(DERIVED)
    const time = Date.now()
    if (time >= derivedChecked && (derivedAt === null || time < derivedAt) && rules.every(({ from }) => derivedInputs.has(from) && derivedInputs.get(from) === state[from])) return
    derivedChecked = time
    let soonest: number | null = null
    for (const rule of rules) {
      derivedInputs.set(rule.from, state[rule.from])
      const at = rule.next?.((state[rule.from] ?? []) as DerivedInput)
      if (at != null && (soonest === null || at < soonest)) soonest = at
    }
    if (soonest === derivedAt) return
    const overdue = derivedAt !== null && derivedAt <= Date.now()
    clearTimeout(derivedTimer)
    derivedAt = soonest
    if (soonest !== null) derivedTimer = setTimeout(() => {
      derivedAt = null
      derivedInputs.clear()
      if (stopped) return
      refreshDerived()
      scheduleDerived()
    }, Math.min(MAX_TIMER, Math.max(0, soonest - Date.now()) + 50))
    if (overdue) refreshDerived()
  }

  function revOf(collection: string, id: string): number {
    return server.get(rk(collection, id))?.rev ?? 0
  }

  function wake() {
    for (const w of revWaiters) {
      if (revOf(w.collection, w.id) < w.rev) continue
      revWaiters.delete(w)
      w.resolve()
    }
  }

  function markDirty(key: SyncedKey, edit?: RowEdit) {
    dirty.add(key)
    rowEdit = rebuildQueued ? undefined : edit
    if (rebuildQueued) return
    rebuildQueued = true
    queueMicrotask(() => {
      rebuildQueued = false
      const keys = dirty
      dirty = new Set()
      if (!stopped) rebuild(keys)
    })
  }

  function expectedRev(k: string): number {
    return (server.get(k)?.rev ?? 0) + (pendingByRk.get(k)?.length ?? 0)
  }

  function madeOver(change: Change): Pick<Mutation, 'from' | 'fromLong'> {
    const fields = change.op === 'delete' ? [] : ASKED_ON_PAGE.has(change.collection) ? Object.keys(change.data).filter(f => !NEVER_ASKED.has(f)) : (ASKED[change.collection] ?? []).filter(f => f in change.data)
    const before = fields.length ? pendingView(rk(change.collection, change.id)) : null
    if (!before) return {}
    const long = Object.fromEntries(fields.flatMap(f => (isLong(before[f]) ? [[f, fingerprint(before[f])]] : [])))
    return { from: Object.fromEntries(fields.filter(f => !(f in long)).map(f => [f, before[f] ?? null])), ...(Object.keys(long).length && { fromLong: long }) }
  }

  function together(change: Change): Pick<Mutation, 'data'> {
    const fields = TOGETHER[change.collection]?.fields ?? []
    if (change.op !== 'patch' || !fields.some(f => f in change.data)) return {}
    const before = pendingView(rk(change.collection, change.id))
    return { data: { ...Object.fromEntries(fields.map(f => [f, before?.[f] ?? null])), ...change.data } }
  }

  function parts(whole: Change): Change[] {
    const known = whole.op === 'put' && whole.collection === VALUES && JOINED[whole.id] && pendingView(rk(VALUES, whole.id))
    const change: Change = known ? { ...whole, op: 'patch' } : whole
    if (change.op === 'patch' && Object.keys(change.data).some(f => joinedIn(change).includes(f)) && !STRICT[change.collection]) {
      const fields = Object.entries(change.data)
      const own = fields.filter(([f]) => ASKED[change.collection]?.includes(f))
      return [fields.filter(field => !own.includes(field)), own].filter(some => some.length).map(some => ({ ...change, data: Object.fromEntries(some) }))
    }
    const before = change.op === 'put' && !STRICT[change.collection] ? pendingView(rk(change.collection, change.id)) : null
    if (!before) return [change]
    const data = Object.fromEntries((ASKED[change.collection] ?? []).filter(f => f in change.data! && !same(before[f], change.data![f])).map(f => [f, change.data![f]]))
    return Object.keys(data).length ? [{ op: 'patch', collection: change.collection, id: change.id, data }, change] : [change]
  }

  const isTold = ({ m, quiet, list }: PendingEntry): boolean => (list ? saidIn(list.did).length > 0 : !!keeper && !quiet && ['issues', 'projects'].includes(m.collection) && (m.op === 'patch' ? Object.keys(m.data).some(f => ASKED[m.collection]?.includes(f)) : m.op === 'put' && m.baseRev === 0))

  function putBack(key: SyncedKey, change: Change): Undo | null {
    const k = rk(change.collection, change.id)
    const last = pendingByRk.get(k)?.at(-1)
    const copy = server.get(k)
    if (!last && copy?.deleted && !FOLDS[key] && change.op === 'put' && same(deletedHere.get(k), change.data)) {
      const data = lastStored.get(k)?.data ?? change.data
      if (!same(data, change.data)) markDirty(key)
      return { change: { ...change, data }, baseRev: copy.rev }
    }
    const tried = !!last && !!resting?.includes(last)
    if (change.op !== 'put' || !last?.cut || (last.sent && !tried) || outlives.has(last.m.mutationId)) return { change }
    const { data: cut, rev } = last.cut
    const { data } = change
    const fields = Object.keys({ ...cut, ...data }).filter(f => !same(cut[f], data[f]))
    if (fields.length && (SYNCED[key] !== 'records' || !fields.every(f => f in data))) return { change }
    const names = new Set(namedIn(change))
    const isOnServer = !!rev && !pending.some(e => isNewIssue(e) && names.has(e.m.id))
    if (tried) {
      if (fields.length || !isOnServer) return { change }
      resting!.splice(resting!.indexOf(last), 1)
      for (const mine of [undone.get(k), held.get(k)]) if (mine?.asked === last) mine.asked = undefined
    }
    dropPending(last, false, true)
    markDirty(key)
    const gone = server.get(k)
    const instead = tried && { instead: last.m.mutationId }
    if (!pendingView(k)) return isOnServer && gone?.deleted ? { change, baseRev: gone.rev, ...instead } : { change }
    if (fields.length) return { change: { ...change, op: 'patch', data: Object.fromEntries(fields.map(f => [f, data[f]])) } }
    return isOnServer ? { change, baseRev: rev, ...instead } : null
  }

  function enqueue(key: SyncedKey, wanted: Change, { quiet = false, baseRev, prior, shown }: EnqueueOptions = {}) {
    const undo: Undo | null = baseRev === undefined ? putBack(key, wanted) : { change: wanted, baseRev }
    if (!undo) return
    const { change } = undo
    const back = baseRev === undefined && undo.baseRev !== undefined
    const k = rk(change.collection, change.id)
    const before = change.op === 'delete' && !STRICT[change.collection] ? pendingView(k) : null
    const waits = pendingByRk.get(k)?.find(e => e.back)?.m
    const cut = before && { data: before, rev: waits?.op === 'put' && waits.baseRev !== undefined ? waits.baseRev : revOf(change.collection, change.id) }
    const m: Mutation = { mutationId: undo.instead ?? mutationId(), ...change }
    const strict = STRICT[change.collection]
    const part = baseRev === undefined && undo.baseRev === undefined && !quiet && shown && joins(change) ? { fields: Object.keys(change.data!), issue: String(shown[FOLDS[key] ?? 'id'] ?? change.id), rev: 0 } : null
    const list = part ? { id: m.mutationId, turn: 0, part, did: { added: [], gone: [], changed: [{ id: change.id, from: { ...startOf(change, shown!), id: change.id }, to: { ...shown, ...change.data, id: change.id } }] } } : baseRev === undefined && undo.baseRev === undefined && !quiet && FOLDS[key] && change.op === 'put' && isList(change.data['value']) ? { id: m.mutationId, turn: 0, did: listChange(entriesOf(shown === undefined ? pendingView(k) : shown), change.data['value']) } : null
    const rebuild = baseRev === undefined && !!strict && change.op === 'put' && prior !== undefined
    const guarded = strict && change.op !== 'delete' && expectedRev(k) > 0 && Object.keys(change.data).some(f => strict.includes(f))
    if (undo.baseRev !== undefined) m.baseRev = undo.baseRev
    else if (!rebuild && change.op === 'put' && change.collection === key && SYNCED[key] === 'records' && expectedRev(k) === 0) m.baseRev = 0
    else if (!rebuild && guarded) m.baseRev = expectedRev(k)
    else if (!quiet && !rebuild && !list) Object.assign(m, madeOver(change), together(change))
    remember(m.mutationId)
    addPending({ m, rk: k, key, quiet, sent: false, parked: held.has(k), tries: 0, ...(cut && { cut }), ...(back && { back }), ...(undo.instead && { instead: true }), ...(list && { list }), ...(!keeper && { made: { over: pendingView(k), at: now() } }), ...(rebuild && { rebuild: intentOf(strict!, prior, change.data!) }) })
    index(key, k)
  }

  const joinedIn = ({ collection, id }: Change): readonly string[] => JOINED[collection === VALUES ? id : collection] ?? []

  const joins = (change: Change): boolean => {
    const fields = change.op === 'patch' ? Object.keys(change.data) : []
    return fields.some(f => joinedIn(change).includes(f)) && fields.every(f => joinedIn(change).includes(f) || (STRICT[change.collection] ? ALONGSIDE[change.collection]?.includes(f) : !ASKED[change.collection]?.includes(f)))
  }

  function startOf({ collection, data }: Change, shown: Data): Data {
    if (collection !== 'documents') return shown
    const me = (store.getState()['session'] as { me: string } | undefined)?.me ?? ''
    return { ...shown, access: accessOf(shown as Pick<Doc, 'access' | 'owner' | 'visibility' | 'draft'>, me, !!data && 'owner' in data) }
  }

  function hold(key: SyncedKey, change: Change): { change: Change | null; fields: Data | null; base?: Data } {
    const strict = STRICT[change.collection]
    const k = rk(change.collection, change.id)
    if (!strict) return { change, fields: null }
    if (change.op === 'delete') {
      drop(k)
      return { change, fields: null }
    }
    const before = pendingView(k)
    if (!before) return { change, fields: null }
    const data = { ...change.data }
    const fields: Data = {}
    for (const f of strict) {
      if (!(f in data)) continue
      if (data[f] !== undefined) fields[f] = data[f]
      if (change.op === 'put' && f in before) data[f] = before[f]
      else delete data[f]
    }
    if (!Object.keys(fields).length) return { change, fields: null }
    const rest = Object.keys(data).length || change.op === 'put' ? { ...change, data } : null
    return { change: rest, fields, base: before }
  }

  const strictOf = (collection: string, data: Data | null | undefined): Data => Object.fromEntries((STRICT[collection] ?? []).map(f => [f, data?.[f]]))

  function revHolding(k: string, collection: string, base: Data): number {
    const copy = server.get(k)
    return copy && !copy.deleted && same(strictOf(collection, copy.data), base) ? copy.rev : 0
  }

  function keep(k: string, collection: string, id: string, fields: Data, base: Data | null | undefined, pin: Pin | null = null) {
    const made = strictOf(collection, base)
    const existing = held.get(k)
    const entry: HeldEntry = existing && (!pin || existing.hold === pin.saw)
      ? existing
      : { collection, id, fields: { ...existing?.fields }, hold: ++holds, ...(pin ? { base: pin.base, madeOn: pin.madeOn } : { base: made, madeOn: revHolding(k, collection, made) }) }
    const back: Data = {}
    for (const [f, value] of Object.entries(fields)) {
      if (!same(entry.fields[f], value)) entry.asked = undefined
      if (same(base?.[f], value) && checked && !mayChange(k, f, value)) {
        if (f in entry.fields) back[f] = value
        delete entry.fields[f]
      } else {
        if (!same(entry.fields[f], value)) entry.returned = f in entry.fields && (same(entry.base[f], value) || wasSent(k, f, value))
        entry.fields[f] = value
      }
    }
    if (!checked) entry.unchecked = true
    if (Object.keys(entry.fields).length) {
      undone.delete(k)
      held.set(k, entry)
    } else {
      cameBack(k, entry, back, made)
      drop(k)
    }
    for (const fn of heldListeners) fn(collection, id, true)
  }

  function cameBack(k: string, entry: HeldEntry, fields: Data, base: Data) {
    if (Object.keys(fields).length) undone.set(k, { ...entry, fields, base, madeOn: revHolding(k, entry.collection, base) || entry.madeOn, returned: true, pings: 0 })
  }

  function caughtUp(k: string) {
    const entry = undone.get(k)
    if (!entry) return
    undone.delete(k)
    for (const fn of heldListeners) fn(entry.collection, entry.id, false)
  }

  function metOther(k: string, record: ServerRecord) {
    const entry = undone.get(k)
    if (!entry) return
    if (record.deleted) return caughtUp(k)
    if (Object.entries(entry.fields).every(([f, value]) => same(record.data?.[f], value))) return
    undone.delete(k)
    const { pings: _pings, ...hold } = entry
    held.set(k, hold)
    for (const fn of heldListeners) fn(entry.collection, entry.id, true)
  }

  const wasSent = (k: string, field: string, value: unknown): boolean => [...unsettled.get(k) ?? []].some(sent => field in sent.fields && same(sent.fields[field], value))

  const mayChange = (k: string, field: string, value: unknown): boolean => [...unsettled.get(k) ?? []].some(sent => field in sent.fields && !same(sent.fields[field], value))

  function settled(k: string, sent: SentText) {
    const all = unsettled.get(k)
    if (!all?.delete(sent)) return
    if (!all.size) unsettled.delete(k)
  }

  function landed(k: string, sent: SentText, rev: number) {
    settled(k, sent)
    const entry = held.get(k)
    if (!entry || entry.hold !== sent.hold || entry.madeOn > rev) return
    entry.base = { ...entry.base, ...sent.fields }
    entry.madeOn = rev
    entry.passed = false
  }

  function neverLanded(k: string, sent: SentText) {
    settled(k, sent)
    letGo(k)
  }

  function letGo(k: string) {
    const entry = held.get(k)
    if (!entry) return
    const back: Data = {}
    for (const [f, value] of Object.entries(entry.fields)) {
      if (!same(entry.base[f], value) || !checked || !same(server.get(k)?.data?.[f], value) || mayChange(k, f, value)) continue
      back[f] = value
      delete entry.fields[f]
    }
    if (Object.keys(entry.fields).length) return
    if (entry.returned) cameBack(k, entry, back, entry.base)
    drop(k)
    const key = keyOf(entry.collection, entry.id)
    if (key) markDirty(key)
    for (const fn of heldListeners) fn(entry.collection, entry.id, false)
  }

  function learn(k: string, record: ServerRecord) {
    for (const sent of [...unsettled.get(k) ?? []]) {
      if (record.rev <= sent.seen) continue
      const next = record.rev === sent.seen + 1
      sent.seen = record.rev
      if (record.rev > sent.baseRev && Object.entries(sent.fields).every(([f, value]) => same(record.data?.[f], value))) landed(k, sent, record.rev)
      else if (next && record.rev > sent.baseRev) neverLanded(k, sent)
      else sent.seen = Infinity
    }
    const entry = held.get(k)
    if (!entry) metOther(k, record)
    if (entry?.restored && Object.keys(entry.fields).some(f => !same(entry.base[f], record.data?.[f]))) entry.passed = true
  }

  function sentText(collection: string, id: string, text: Data, baseRev: number, hold: number | null) {
    const k = rk(collection, id)
    const strict = STRICT[collection] ?? []
    const sent: SentText = { fields: Object.fromEntries(Object.entries(text).filter(([f]) => strict.includes(f))), baseRev, hold, seen: revOf(collection, id) }
    const all = unsettled.get(k) ?? new Set()
    const older = [...all]
    unsettled.set(k, all.add(sent))
    return (fate: 'landed' | 'refused' | 'conflict' | 'unknown', rev = 0) => {
      if (fate === 'unknown') return
      if (fate === 'landed') {
        for (const one of older) if (one.baseRev < rev) settled(k, one)
        if (unsettled.get(k)?.has(sent)) landed(k, sent, rev)
        letGo(k)
        if (held.has(k) && older.some(one => unsettled.get(k)?.has(one))) moveOn(k, collection, id)
      } else {
        if (fate === 'refused') for (const one of older) if (one.baseRev === baseRev && same(one.fields, sent.fields)) settled(k, one)
        neverLanded(k, sent)
      }
    }
  }

  function sendParked(k: string, leaving = false): boolean {
    const waiting = pendingByRk.get(k) ?? []
    if (sending || !waiting.length || !waiting.every(e => e.parked && e.m.op === 'patch' && e.m.baseRev === undefined)) return false
    for (const e of waiting) e.parked = false
    void flush(leaving)
    return true
  }

  function moveOn(k: string, collection: string, id: string) {
    const key = keyOf(collection, id)
    if (!key || pendingByRk.get(k)?.some(e => !e.parked) || sendParked(k)) return
    enqueue(key, { op: 'patch', collection, id, data: {} }, { quiet: true })
    pendingByRk.get(k)!.at(-1)!.parked = false
    void flush()
  }

  async function moveOnNow(collection: string, id: string): Promise<void> {
    const stuck = [...unsettled.get(rk(collection, id)) ?? []].filter(sent => !sent.moved)
    if (!stuck.length || stopped || signedOut) return
    if (sendParked(rk(collection, id), true)) {
      for (const sent of stuck) sent.moved = true
      return
    }
    const m: Mutation = { mutationId: mutationId(), op: 'patch', collection, id, data: {} }
    const moved = (yes: boolean) => {
      for (const sent of stuck) sent.moved = yes
    }
    remember(m.mutationId)
    moved(true)
    await fetch(`${base}/sync/mutations`, { method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ mutations: [m] }), keepalive: true }).then(res => {
      if (!res.ok) moved(false)
    }, () => moved(false))
  }

  const mayLand = (collection: string, id: string, { hold = null, from = 0 }: { hold?: number | null; from?: number } = {}): Data[] => [...unsettled.get(rk(collection, id)) ?? []].filter(sent => (hold === null || sent.hold === hold) && sent.baseRev >= from).map(sent => sent.fields)

  function drop(k: string) {
    if (!held.delete(k)) return
    let any = false
    for (const e of pendingByRk.get(k) ?? []) {
      if (!e.parked) continue
      e.parked = false
      any = true
    }
    if (any) queueMicrotask(() => void flush())
  }

  function onStoreChange() {
    if (stopped) return
    scheduleDerived()
    const state = store.getState()
    let queued = false
    for (const key of syncedKeys()) {
      if (state[key] === shadow[key]) continue
      const othersCurrent = currentRows.has(key) || editedRows.has(key)
      invalidateRows(key)
      if (othersCurrent) editedRows.add(key)
      if (!(key in state) && !(key in shadow)) continue
      let previous: ReturnType<typeof project> | null = null
      const seen = shadow[key]
      shadow[key] = state[key]
      try {
        const made = changes(key, seen, state[key])
        const inTurn = key === 'issues' ? [...made.filter(change => change.op !== 'patch'), ...made.filter(change => change.op === 'patch')] : made
        for (const raw of inTurn) {
          if (staysHere(raw)) continue
          const { change, fields, base } = hold(key, raw)
          if (fields) {
            const k = rk(raw.collection, raw.id)
            keep(k, raw.collection, raw.id, fields, base, pins.get(k)?.armed ? pins.get(k) : null)
          }
          if (before && !keeper && change?.op === 'patch') edits.push({ k: rk(change.collection, change.id), data: change.data, at: now() })
          if (change) {
            const prior = change.op === 'put' && STRICT[change.collection] ? (previous ??= project(key, seen)).get(rk(change.collection, change.id))?.data : undefined
            const own = FOLDS[key] && change.op === 'put' ? project(key, { [change.id]: (seen as Data | undefined)?.[change.id] }).get(rk(change.collection, change.id))?.data ?? null : undefined
            for (const part of parts(change)) enqueue(key, part, { prior, shown: joins(part) ? (previous ??= project(key, seen)).get(rk(change.collection, change.id))?.data : own })
            queued = true
          }
        }
      } catch (error) {
        shadow[key] = seen
        throw error
      }
    }
    if (queued) void flush()
  }

  function release(collection: string, id: string, sent?: Data | null, rev?: number, holdId?: number | null) {
    const k = rk(collection, id)
    const copy = server.get(k)
    if (rev !== undefined && copy?.data && !copy.deleted && copy.rev < rev && Object.keys(sent ?? {}).length) setServer({ ...copy, data: { ...copy.data, ...sent }, rev })
    const pin = pins.get(k)
    const fields = Object.entries(sent ?? {})
    if (pin && rev !== undefined && fields.length && fields.every(([f, value]) => f in pin.base && same(pin.base[f], value))) pin.madeOn = rev
    const entry = held.get(k)
    if (!entry || (holdId !== undefined && holdId !== entry.hold) || (rev !== undefined && entry.madeOn > rev)) return
    const back: Data = {}
    for (const [f, value] of fields) {
      if (!same(entry.fields[f], value) || (rev !== undefined && mayChange(k, f, value))) continue
      if (rev !== undefined && entry.returned) {
        if (!same(server.get(k)?.data?.[f], value)) continue
        back[f] = value
      }
      delete entry.fields[f]
    }
    if (sent && !Object.keys(entry.fields).length) cameBack(k, entry, back, { ...entry.base, ...sent })
    if (!sent || !Object.keys(entry.fields).length) drop(k)
    else if (rev !== undefined && Object.keys(sent).some(f => f in entry.base)) {
      entry.madeOn = rev
      entry.base = { ...entry.base, ...sent }
    }
    const key = keyOf(collection, id)
    if (key) markDirty(key)
  }

  function intentOf(strict: readonly string[], prior: Data = {}, data: Data): Intent {
    const intent: Intent = {}
    for (const f of new Set([...Object.keys(prior), ...Object.keys(data)])) {
      if (strict.includes(f) || same(prior[f], data[f])) continue
      intent[f] = { from: prior[f], to: data[f] }
    }
    return intent
  }

  function rebuilt(entry: PendingEntry): boolean {
    const copy = server.get(entry.rk)
    if (!copy || copy.deleted) return false
    const data = { ...copy.data }
    for (const [f, { from, to }] of Object.entries(entry.rebuild!)) {
      if (!same(data[f], from) && !same(data[f], to)) return false
      if (to === undefined) delete data[f]
      else data[f] = to
    }
    entry.m = { ...entry.m, data, baseRev: copy.rev } as Mutation
    return true
  }

  function goneAfter(entry: PendingEntry): string[] {
    const all = pendingByRk.get(entry.rk) ?? []
    return all.slice(all.indexOf(entry) + 1).flatMap(e => e.list?.did.gone ?? [])
  }

  const stillDone = (entry: PendingEntry, { did }: ListEntry): ListChange => withoutGone(did, goneAfter(entry))

  function standAlone() {
    for (const e of pending.slice()) {
      const part = e.list?.part
      if (!part || e.sent || pendingByRk.get(e.rk)?.[0] !== e) continue
      const copy = server.get(e.rk)
      if (copy && !copy.deleted && part.fields.includes('owner') && e.list!.did.changed.some(({ from, to }) => overtaken(copy.data!, from, to))) {
        dropPending(e)
        markDirty(e.key)
        conflicted(e, copy)
      }
      if (!copy?.deleted) continue
      const own = changedList([], stillDone(e, e.list!))
      const list = entriesOf(pendingView(rk(e.m.collection, part.issue)))
      dropPending(e)
      markDirty(e.key)
      if (own.length) enqueue(e.key, { op: 'put', collection: e.m.collection, id: part.issue, data: { value: [...list, ...own] } }, { shown: { value: list } })
    }
  }

  function joinList(entry: PendingEntry, list: ListEntry) {
    const copy = server.get(entry.rk)
    if (list.part) {
      list.part.rev = copy?.rev ?? 0
      entry.m = partOf(entry, list, list.part.fields, copy?.data ?? {})
      return
    }
    entry.m = { ...entry.m, op: 'put', data: { value: changedList(entriesOf(copy?.deleted ? null : copy?.data), stillDone(entry, list)) }, baseRev: copy?.rev ?? 0 } as Mutation
  }

  function partOf(entry: PendingEntry, list: ListEntry, fields: readonly string[], before: Data): Mutation {
    const { mutationId, collection, id } = entry.m
    return { mutationId, op: 'patch', collection, id, data: fieldsAfter(before, id, stillDone(entry, list), fields), from: Object.fromEntries(fields.map(f => [f, before[f] ?? null])) }
  }

  function nothingLeft(entry: PendingEntry, list: ListEntry): boolean {
    const did = stillDone(entry, list)
    return doesNothing(did) || (!!server.get(entry.rk)?.deleted && !changedList([], did).length)
  }

  function joinAgain(entry: PendingEntry, list: ListEntry, outcome: Outcome) {
    if (outcome.status === 'conflict') {
      if ((outcome.record?.rev ?? 0) < (entry.m.baseRev ?? list.part?.rev ?? 0)) server.delete(entry.rk)
      if (outcome.record) setServer(outcome.record)
    } else if (list.part) setServer({ collection: entry.m.collection, id: entry.m.id, data: null, rev: server.get(entry.rk)?.rev ?? 0, deleted: true })
    markDirty(entry.key)
    const oldId = entry.m.mutationId
    pendingIds.delete(oldId)
    settleOwn(oldId)
    entry.m = { ...entry.m, mutationId: listId({ ...list, turn: ++list.turn }) }
    remember(entry.m.mutationId)
    pendingIds.add(entry.m.mutationId)
    settledOwn.delete(entry.m.mutationId)
    entry.tries++
    entry.sent = false
    if (entry.tries > REJOINS) {
      list.rests = true
      void Promise.resolve(wait(backoff(entry.tries - REJOINS))).then(() => {
        list.rests = false
        void flush()
      })
    }
    for (const fn of queueListeners) fn({})
  }

  function joinAfter(entry: PendingEntry, list: ListEntry, before: Data): Mutation {
    if (list.part) return partOf(entry, list, list.part.fields, before)
    const { mutationId, collection, id } = entry.m
    const value = entriesOf(before)
    return { mutationId, op: 'patch', collection, id, data: { value: changedList(value, stillDone(entry, list)) }, from: { value } }
  }

  const waitsStill = (e: PendingEntry): boolean => e.parked || !!e.list?.rests || !!keeper?.waits(e)

  const notYet = (e: PendingEntry): boolean => e.sent || ((!!e.rebuild || !!e.list) && pendingByRk.get(e.rk)?.[0] !== e) || waitsStill(e)

  function conflicted(entry: PendingEntry, record: ServerRecord | null | undefined) {
    if (entry.quiet) return
    const conflict: Conflict = { key: entry.key, collection: entry.m.collection, id: entry.m.id, mine: entry.m, server: record ?? null }
    const handler = conflictHandlers.get(entry.m.collection)
    if (handler) handler(conflict)
    else unresolved.push(conflict)
  }

  function heard(tell: (made: Keeper) => void) {
    if (keeper) tell(keeper)
    else unheard.push(tell)
  }

  function cannotRebuild(entry: PendingEntry) {
    dropPending(entry)
    markDirty(entry.key)
    conflicted(entry, server.get(entry.rk))
  }

  function askAnew(entry: PendingEntry, baseRev: number | undefined) {
    const { mutationId: old } = entry.m
    const echo = echoed.get(old)
    pendingIds.delete(old)
    settleOwn(old)
    echoed.delete(old)
    if (echo) setServer(echo)
    entry.m = { ...entry.m, mutationId: mutationId(), ...(baseRev !== undefined && { baseRev }) }
    remember(entry.m.mutationId)
    pendingIds.add(entry.m.mutationId)
    settledOwn.delete(entry.m.mutationId)
    entry.tries++
    entry.sent = false
  }

  function takeAnswer(entry: PendingEntry, record: ServerRecord) {
    const { key, m } = entry
    const copy = server.get(entry.rk)
    const othersCurrent = editedRows.has(key) && !waitsIn(key)
    setServer(record)
    if (othersCurrent) editedRows.add(key)
    if (entry.rebuild || record.rev !== (copy?.rev ?? 0) + 1) return markDirty(key)
    if (m.op === 'delete' || (m.op === 'put' && same(record.data, m.data))) return
    if (m.op === 'patch') {
      const saved = record.data ?? {}
      const shown: Data = { ...copy?.data, ...m.data }
      if (Object.keys({ ...shown, ...saved }).every(f => same(saved[f] ?? null, shown[f] ?? null))) return
    }
    const rows = othersCurrent && record.data?.['id'] === record.id ? store.getState()[key] : null
    const before = Array.isArray(rows) ? (rows as Data[]).find(row => row['id'] === record.id) : null
    markDirty(key, before && record.data ? { key, before, after: record.data, own: true } : undefined)
  }

  function withUndoes(m: Mutation): Mutation {
    const { undoes: old, ...rest } = m
    const undoes = m.op === 'patch' && m.from ? takenOut?.undoes(m.collection, m.id, m.from, m.data) : undefined
    return undoes ? { ...rest, undoes } : old ? rest : m
  }

  function learnFrom(m: Mutation) {
    if (m.op === 'patch' && m.from) takenOut?.learn(m.collection, m.id, m.from, m.data, m.mutationId)
  }

  function settle(entry: PendingEntry, result: MutationResult) {
    const outcome = result.status === 'duplicate' ? result.first : result
    if (outcome.status === 'applied') learnFrom(entry.m)
    if (outcome.status === 'refused') keeper?.withoutIt(entry)
    const gone = outcome.status === 'refused' && GONE.includes(outcome.reason ?? '')
    if (entry.list && (outcome.status === 'conflict' || (gone && entry.tries < REBUILDS))) return joinAgain(entry, entry.list, outcome)
    if (entry.list && outcome.status === 'applied') heard(made => made.missed(entry, outcome.record))
    if (entry.again) return keeper!.settle(entry, outcome, result.status === 'duplicate' && checked)
    const isDelete = entry.back && result.status === 'duplicate' && (outcome.status === 'applied' ? outcome.record.deleted : outcome.status === 'refused' && GONE.includes(outcome.reason ?? ''))
    if (isDelete && entry.tries < REBUILDS) {
      askAnew(entry, entry.m.baseRev)
      if (FOLDS[entry.key]) entry.list ??= { id: entry.m.mutationId, turn: 0, did: listChange([], entriesOf(entry.m.data)) }
      return
    }
    if (entry.back && outcome.status === 'conflict' && !outcome.record?.deleted) {
      if (outcome.record) setServer(outcome.record)
      dropPending(entry, false, true)
      markDirty(entry.key)
      return
    }
    if ((entry.rebuild || entry.back) && outcome.status === 'conflict' && outcome.record && !!outcome.record.deleted === !!entry.back && entry.tries < REBUILDS) {
      setServer(outcome.record)
      markDirty(entry.key)
      return askAnew(entry, entry.back ? outcome.record.rev : undefined)
    }
    if ((outcome.status === 'conflict' && ((entry.m.from && !ASKED_ON_PAGE.has(entry.m.collection)) || (isNewIssue(entry) && !(outcome.record?.deleted && deletedHere.has(entry.rk))))) || (outcome.status === 'refused' && isTold(entry))) {
      if (outcome.status === 'refused') refusedNow(entry, outcome.reason, { message: outcome.message, told: true })
      if (keeper) return keeper.turnedAway(entry, outcome)
      turnedAway.set(entry, outcome)
      entry.parked = true
      entry.sent = false
      return
    }
    dropPending(entry, outcome.status === 'applied' || (entry.m.op === 'delete' && outcome.status === 'refused' && GONE.includes(outcome.reason ?? '')))
    if (outcome.status === 'applied') {
      if (entry.m.op === 'delete') deletedHere.set(entry.rk, entry.cut?.data ?? null)
      takeAnswer(entry, outcome.record)
      if (undone.get(entry.rk)?.asked === entry) caughtUp(entry.rk)
      if (entry.m.collection === 'teams' && entry.m.op === 'patch' && entry.m.data['joined'] === true) markDirty(entry.key)
      saveCache()
      wake()
      return
    }
    if (outcome.record) setServer(outcome.record)
    markDirty(entry.key)
    if (outcome.status === 'conflict') {
      if (entry.quiet) return
      if (result.status !== 'duplicate' && entry.m.op === 'put' && entry.m.baseRev === 0 && outcome.record?.deleted) {
        enqueue(entry.key, { op: 'put', collection: entry.m.collection, id: entry.m.id, data: entry.m.data }, { baseRev: outcome.record.rev })
        return
      }
      conflicted(entry, outcome.record)
      return
    }
    const benign = entry.m.op === 'delete' && GONE.includes(outcome.reason ?? '')
    if (benign) return
    log('remote.refused', { collection: entry.m.collection, id: entry.m.id, reason: outcome.reason })
    refusedNow(entry, outcome.reason, { message: outcome.message })
  }

  function refusedNow({ m, quiet, back }: PendingEntry, reason: string | undefined, info: RefusedInfo) {
    if (quiet && !back) info.quiet = true
    for (const fn of [...refusedListeners]) fn(m, reason, info)
  }

  function readByRuns({ m, rebuild }: PendingEntry): boolean {
    const fields = RUN_READS[m.collection] ?? []
    return m.op === 'delete' || Object.keys(rebuild ?? m.data ?? {}).some(f => fields.includes(f))
  }

  function landing(collection: string, id: string | null = null, { parked = true }: { parked?: boolean } = {}): Promise<boolean> | null {
    if (before) return before().then(() => {
      before = null
      return landing(collection, id, { parked }) ?? true
    })
    const refused = [...unsaved].filter(([, r]) => r.collection === collection && (id === null || r.id === id))
    for (const [k] of refused) unsaved.delete(k)
    if (refused.length) return Promise.resolve(false)
    const waiting = pending.filter(e => e.m.collection === collection && (id === null || e.m.id === id) && (parked || !e.parked) && readByRuns(e))
    if (!waiting.length) return null
    return Promise.all(waiting.map(e => new Promise<boolean>(land => {
      const lands = landings.get(e)
      if (lands) lands.add(land)
      else landings.set(e, new Set([land]))
    }))).then(all => all.every(Boolean))
  }

  const busy = (): boolean => sending || !pending.every(e => e.parked)

  async function flush(leaving = false): Promise<void> {
    if (sending || stopped || signedOut) return
    standAlone()
    const batch: PendingEntry[] = []
    const texts: string[] = []
    let room = REQUEST_BYTES
    const waiting = new Set<string>()
    const early = beforeItsIssue(pending)
    for (const e of [...pending]) {
      if (batch.length >= atOnce) break
      const tooEarly = early(e)
      if (waiting.has(e.rk)) continue
      if (tooEarly || e.rebuild || e.list || e.again || e.back) waiting.add(e.rk)
      if (tooEarly || notYet(e)) continue
      if (e.rebuild && !rebuilt(e)) {
        waiting.delete(e.rk)
        cannotRebuild(e)
        continue
      }
      if (e.list) keeper?.catchUp(e)
      if (e.list && nothingLeft(e, e.list)) {
        waiting.delete(e.rk)
        heard(made => made.missed(e, null))
        dropPending(e, true)
        markDirty(e.key)
        continue
      }
      if (e.list) joinList(e, e.list)
      else if (e.again) keeper!.ready(e)
      e.m = withUndoes(e.m)
      const text = JSON.stringify(e.m)
      room -= bytesOf(text) + 1
      if (room < 0 && batch.length) break
      batch.push(e)
      texts.push(text)
    }
    if (!batch.length) {
      if (pending.some(e => e.sent || e.list?.rests)) return
      for (const fn of idleWaiters) fn()
      idleWaiters.clear()
      return
    }
    sending = true
    for (const e of batch) {
      e.sent = true
      if (leaving) outlives.add(e.m.mutationId)
      const mine = undone.get(e.rk) ?? held.get(e.rk)
      if (mine) mine.asked ??= e
    }
    let body = `{"mutations":[${texts.join(',')}]}`
    const post = (signal?: AbortSignal, keepalive = false) => fetch(`${base}/sync/mutations`, { method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'same-origin', body, ...(signal ? { signal } : {}), ...(keepalive ? { keepalive } : {}) })
    const control = aborter()
    let res: SyncResponse | null = null
    for (let attempt = 0; !stopped && !signedOut; attempt++) {
      try {
        res = await post(control?.signal, leaving && attempt === 0)
        reached(true)
        if (res.status < 500 && res.status !== 408 && res.status !== 429 && !(res.status === 403 && refusedForNow((await res.json().catch(() => null) as { error?: unknown } | null)?.error))) break
      } catch {
        res = null
        reached(false)
      }
      setStatus('offline')
      if (stopped || signedOut) break
      resting = batch
      await waitForRetry(res?.status === 429 ? backoff(attempt) : reconnectDelay(attempt, random))
      resting = null
      if (!batch.length) {
        sending = false
        return flush()
      }
      body = JSON.stringify({ mutations: batch.map(e => e.m) })
    }
    sending = false
    if (stopped) return
    if (signedOut) {
      for (const e of batch) e.sent = false
      return
    }
    if (!res) return
    if (res.status === 401) {
      for (const e of batch) e.sent = false
      setStatus('signed-out')
      return
    }
    if (transport === 'offline') setStatus(streaming ? 'live' : 'connecting')
    if (!res.ok && batch.length > 1 && SPLIT_ON.includes(res.status)) {
      log('remote.batch_split', { status: res.status, changes: batch.length })
      atOnce = Math.ceil(batch.length / 2)
      for (const e of batch) {
        e.sent = false
        outlives.delete(e.m.mutationId)
      }
    } else if (!res.ok) {
      log('remote.batch_refused', { status: res.status })
      for (const e of batch) {
        keeper?.withoutIt(e)
        if (e.again || isTold(e)) heard(made => made.turnedDown(e))
        dropPending(e)
        markDirty(e.key)
        if (!e.again) refusedNow(e, undefined, isTold(e) ? { told: true } : {})
      }
    } else {
      atOnce = Math.min(BATCH, atOnce * 2)
      if (queued()) void flush()
      if (signedOut || stopped) return
      const answer = await answerOf(batch, res, control, post)
      if (answer === STOPPED || answer === SIGNED_OUT || stopped || signedOut) return
      let failure: { error: unknown } | null = null
      for (const [i, e] of batch.entries()) {
        if (stopped) break
        try {
          settle(e, answer.results[i]!)
        } catch (error) {
          failure ??= { error }
        }
      }
      void flush()
      if (failure) throw failure.error
      return
    }
    void flush()
  }

  async function closing(): Promise<void> {
    if (stopped || signedOut) return
    if (!sending) return flush(true)
    standAlone()
    const early = beforeItsIssue(pending)
    const waiting = new Set<string>()
    const lists = new Map<string, Data>()
    const list: Mutation[] = []
    let left = CLOSING_BYTES
    for (const e of pending) {
      const part = e.sent ? undefined : e.list?.part
      const before = part ? pendingView(e.rk, e) : e.list && !e.sent ? lists.get(e.rk) : undefined
      if (!e.sent && (waiting.has(e.rk) || e.rebuild || (e.again && !e.list) || early(e) || (before ? waitsStill(e) : lists.has(e.rk) || notYet(e)))) {
        waiting.add(e.rk)
        continue
      }
      if (!e.sent && keeper?.overtaken(e).length) {
        waiting.add(e.rk)
        continue
      }
      if (e.list && !e.sent && !before) joinList(e, e.list)
      const m = e.sent ? e.m : withUndoes(before ? joinAfter(e, e.list!, before) : e.m)
      learnFrom(m)
      left -= bytesOf(JSON.stringify(m)) + 1
      if (left < 0) break
      if (e.list && !e.list.part) lists.set(e.rk, m.data!)
      if (e.back) waiting.add(e.rk)
      if (outlives.has(m.mutationId)) continue
      outlives.add(m.mutationId)
      list.push(m)
    }
    if (list.length) await fetch(`${base}/sync/mutations`, { method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ mutations: list }), keepalive: true }).then(() => {}, () => {})
  }

  function queued(): boolean {
    const waiting = new Set<string>()
    const early = beforeItsIssue(pending)
    for (const e of pending) {
      const tooEarly = early(e)
      if (waiting.has(e.rk)) continue
      if (tooEarly || e.rebuild || e.list || e.again || e.back) waiting.add(e.rk)
      if (tooEarly || notYet(e)) continue
      return true
    }
    return false
  }

  function whole(got: unknown, batch: PendingEntry[]): got is MutationAnswer {
    const answer = got as MutationAnswer | null | undefined
    if (!answer || !Array.isArray(answer.results) || answer.results.length !== batch.length) return false
    return batch.every((e, i) => {
      const result = answer.results[i]
      if (!result || typeof result !== 'object' || result.mutationId !== e.m.mutationId) return false
      const outcome: Outcome | undefined = result.status === 'duplicate' ? result.first : result
      if (!outcome || typeof outcome !== 'object' || !OUTCOMES.includes(outcome.status)) return false
      return outcome.status !== 'applied' || recordShaped(outcome.record)
    })
  }

  function recordShaped(record: Partial<ServerRecord> | null | undefined): boolean {
    return !!record && typeof record === 'object' && typeof record.collection === 'string' && typeof record.id === 'string' && typeof record.rev === 'number'
  }

  function answerOf(batch: PendingEntry[], first: SyncResponse, firstControl: AbortController | null, post: (signal?: AbortSignal) => Promise<SyncResponse>): Promise<Ended> {
    return new Promise(resolve => {
      let done = false
      let late = false
      let again: AbortController | null = null
      let timer: Timer | null = null
      const end = (value: Ended) => {
        if (done) return
        done = true
        asking.delete(end)
        timer?.cancel()
        firstControl?.abort()
        again?.abort()
        if (late) {
          overdue--
          show()
        }
        resolve(stopped ? STOPPED : value)
      }
      asking.add(end)
      const read = (res: SyncResponse) => {
        Promise.resolve()
          .then(() => res.json())
          .then(answer => {
            if (whole(answer, batch)) end(answer)
          }, () => {})
      }
      const nap = (ms: number) => {
        timer = pause(ms)
        return timer.promise
      }
      read(first)
      const ask = async (): Promise<void> => {
        await nap(READ_WITHIN)
        if (done) return
        late = true
        overdue++
        show()
        let within = READ_WITHIN
        for (let attempt = 0; !done && !stopped && !signedOut; attempt++) {
          again = aborter()
          const control = again
          const window = pause(within)
          timer = window
          const { res, slow } = await Promise.race<{ res: SyncResponse | null; slow?: boolean }>([post(control?.signal).then(got => ({ res: got }), () => ({ res: null })), window.promise.then(() => ({ res: null, slow: true }))])
          window.cancel()
          if (done) return
          if (!res) {
            control?.abort()
            if (slow) within = Math.min(within * 2, READ_LIMIT)
            await nap(backoff(attempt))
            continue
          }
          if (res.status === 401) return setStatus('signed-out')
          if (!res.ok) {
            control?.abort()
            await nap(backoff(attempt))
            continue
          }
          read(res)
          await nap(within)
          if (done) return
          control?.abort()
          within = Math.min(within * 2, READ_LIMIT)
        }
        end(STOPPED)
      }
      void ask()
    })
  }

  function apply(change: StreamChange<Cursor>) {
    setCursor(typeof change.seq === 'number' && typeof cursor === 'number' ? Math.max(cursor, change.seq) : change.seq)
    const record: ServerRecord = { collection: change.collection, id: change.id, data: change.data, rev: change.rev, deleted: change.deleted }
    const k = rk(change.collection, change.id)
    if (own.has(change.mutationId)) {
      if (pendingIds.has(change.mutationId)) {
        echoed.set(change.mutationId, record)
        return
      }
      const known = server.get(k)?.rev ?? 0
      if (record.rev === known) return saveCache()
      if (!setServer(record)) return
      saveCache()
      const key = keyOf(change.collection, change.id)
      if (key && record.rev > known) markDirty(key)
      return
    }
    const before = currentRows.has(change.collection) && !pending.length && !held.size ? server.get(k)?.data : null
    if (!setServer(record)) return
    saveCache()
    if (record.deleted) {
      pins.delete(k)
      drop(k)
    }
    const key = keyOf(change.collection, change.id)
    if (!key) return
    if (before && record.data && !record.deleted && typeof record.id === 'string' && before['id'] === record.id && record.data['id'] === record.id) markDirty(key, { key, before, after: record.data })
    else markDirty(key)
  }

  function copyChecked() {
    if (checked) return
    checked = true
    for (const k of [...held.keys()]) letGo(k)
    for (const go of [...checkWaiters]) go()
    checkWaiters.clear()
  }

  function fill(records: ServerRecord[], seq: Cursor, whole = false) {
    currentRows.clear()
    rowEdit = undefined
    complete = whole
    server.clear()
    echoed.clear()
    byKey.clear()
    for (const e of pending) index(e.key, e.rk)
    for (const record of records) setServer(record)
    setCursor(seq)
  }

  async function loadSnapshot({ known = 0 }: { known?: number } = {}): Promise<'unchanged' | 'fresh' | false> {
    const early = prefetched
    prefetched = null
    const answer = early && (await early.catch(() => null))
    const usable = answer && (answer.res.status !== 304 || (known > 0 && answer.seq === known && closedOf(answer).join() === closed.join()))
    const headers = known > 0 ? copyHeaders(known, closed) : undefined
    const res = usable ? answer.res : await fetch(`${base}/sync/snapshot`, headers ? { credentials: 'same-origin', headers } : { credentials: 'same-origin' })
    if (res.status === 401) return false
    if (res.status === 304 && known > 0) {
      complete = true
      copyChecked()
      return 'unchanged'
    }
    if (!res.ok) throw Object.assign(new Error(`snapshot answered ${res.status}`), { status: res.status })
    const snap = (await res.json()) as Snapshot<Cursor>
    observeSharing(snap)
    fill(snap.records, snap.seq, true)
    closed = closedOf(snap)
    counted = !!snap.numbers
    raiseNumbers(snap.numbers)
    copyChecked()
    saveCache()
    return 'fresh'
  }

  async function readCache(): Promise<Snapshot | null> {
    if (!cache) return null
    try {
      const snap = (await cache.read()) as Partial<Snapshot> | null | undefined
      return snap && Array.isArray(snap.records) && Number.isSafeInteger(snap.seq) ? (snap as Snapshot) : null
    } catch {
      return null
    }
  }

  function seedDefaults() {
    const fresh = defaults()
    for (const key of syncedKeys()) {
      if (!(key in fresh)) continue
      const kept = (MIRRORS as Partial<Record<SyncedKey, unknown>>)[key] && byKey.has(key) ? valueOf(key) : undefined
      for (const [k, entry] of project(key, kept ?? fresh[key])) {
        if (pendingByRk.has(k)) continue
        if (server.has(k)) {
          const fill = backfill(key, server.get(k), entry.data)
          if (fill) enqueue(key, { op: 'patch', collection: entry.collection, id: entry.id, data: fill }, { quiet: true })
          continue
        }
        enqueue(key, { op: 'put', collection: entry.collection, id: entry.id, data: JSON.parse(JSON.stringify(entry.data)) }, { quiet: true, baseRev: 0 })
      }
    }
  }

  function connect() {
    if (stopped || signedOut) return
    if (transport !== 'offline') setStatus('connecting')
    const es = new EventSource(`${base}/sync/stream?after=${cursor}&closed=${encodeURIComponent(closed.join())}`, { withCredentials: true })
    source = es
    streaming = false
    for (const entry of undone.values()) entry.pings = 0
    heardAt = now()
    const heard = () => {
      if (source === es) heardAt = now()
    }
    es.addEventListener('ping', () => {
      heard()
      if (source === es && streaming) for (const [k, entry] of [...undone]) if (++entry.pings > settlePings) caughtUp(k)
    })
    es.addEventListener('change', event => {
      if (source !== es) return
      heard()
      apply(JSON.parse(event.data) as StreamChange<Cursor>)
    })
    es.addEventListener('ready', event => {
      if (source !== es) return
      heard()
      const { beatMs } = JSON.parse(event.data) as { beatMs?: number }
      silentMs = beatMs ? 2 * beatMs + BEAT_SLACK_MS : SILENT_MS
      settlePings = beatMs ? Math.ceil(CAUGHT_UP_MS / beatMs) : 1
      copyChecked()
      streaming = true
      streamFailures = 0
      if (transport !== 'offline') setStatus('live')
      retry.now()
    })
    es.addEventListener('resync', () => {
      if (source !== es) return
      es.close()
      source = null
      streaming = false
      if (transport !== 'offline') setStatus('connecting')
      void resync()
    })
    es.onerror = () => dropStream(es)
  }

  function dropStream(es: StreamSource) {
    if (source !== es) return
    es.close()
    source = null
    streaming = false
    void reconnect()
  }

  function watch() {
    if (!source || now() - heardAt < silentMs) return
    silentMs = Math.min(SILENT_MS, silentMs * 2)
    dropStream(source)
  }

  function tryNow() {
    watch()
    reconnectNow?.()
    retry.now()
  }

  async function reconnect(): Promise<void> {
    if (stopped || signedOut) return
    setStatus('connecting')
    const delay = reconnectDelay(streamFailures++, random)
    const shown = new Promise<void>(resolve => { reconnectNow = resolve })
    if (streamFailures % 4 === 0) {
      try {
        const res = await fetch(`${base}/auth/session`, { credentials: 'same-origin', signal: AbortSignal.timeout(SESSION_WITHIN_MS) })
        if (res.status === 401) return setStatus('signed-out')
      } catch {}
    }
    if (stopped || signedOut) return
    await waitForRetry(delay, shown)
    reconnectNow = null
    connect()
  }

  async function resync(): Promise<void> {
    try {
      if (!(await loadSnapshot())) return setStatus('signed-out')
      rebuild(syncedKeys().filter(key => key in store.getState() || byKey.has(key)))
      connect()
    } catch (error) {
      log('remote.resync_failed', { error: String(error) })
      void reconnect()
    }
  }

  function begin() {
    seedDefaults()
    const state = store.getState()
    for (const key of syncedKeys()) if (key in state) shadow[key] = state[key]
    rebuild(syncedKeys().filter(key => key in state || byKey.has(key)))
    unsubscribe = store.subscribe(onStoreChange)
    scheduleDerived()
    const stopEvery = every(watch, WATCH_MS)
    const stopVisible = visible(tryNow)
    const stopActed = acted(() => {
      if (now() - actedAt < ACT_GAP_MS) return
      actedAt = now()
      tryNow()
    })
    unwatch = () => {
      stopEvery()
      stopVisible()
      stopActed()
    }
  }

  async function revalidate(known: number): Promise<void> {
    try {
      const result = await loadSnapshot({ known })
      if (!result) return setStatus('signed-out')
      if (stopped) return
      seedDefaults()
      const state = store.getState()
      const reuseIssues = result === 'unchanged' && cursor === known && currentRows.has('issues') && !pending.length && !held.size && !dirty.has('issues') && state['issues'] === shadow['issues']
      rebuild(syncedKeys().filter(key => !(reuseIssues && key === 'issues') && (key in state || byKey.has(key))))
      connect()
      void flush()
    } catch (error) {
      log('remote.revalidate_failed', { error: String(error) })
      void reconnect()
    }
  }

  async function start(): Promise<boolean> {
    store.update({ remote: { status } })
    const cached = await readCache()
    if (cached) {
      observeSharing(cached)
      fill(cached.records, cached.seq)
      closed = closedOf(cached)
      counted = !!cached.numbers
      raiseNumbers(cached.numbers)
      begin()
      void revalidate(cached.numbers ? cached.seq : 0)
      return true
    }
    if (!(await loadSnapshot())) {
      setStatus('signed-out')
      return false
    }
    begin()
    connect()
    void flush()
    return true
  }

  function copyOf(entry: HeldEntry | undefined): HeldCopy | null {
    if (!entry) return null
    const k = rk(entry.collection, entry.id)
    return { hold: entry.hold, fields: { ...entry.fields }, baseRev: revHolding(k, entry.collection, entry.base) || entry.madeOn, data: view(k), base: Object.fromEntries(Object.keys(entry.fields).map(f => [f, entry.base[f]])), passed: !!entry.passed }
  }

  const onQueue = (fn: (change?: { added?: PendingEntry; dropped?: PendingEntry }) => void) => {
    queueListeners.add(fn)
    return () => queueListeners.delete(fn)
  }

  return {
    start,
    draftOwner,
    keep(make: (queue: Queue) => Keeper): Keeper {
      const made = keeper = make({ server, echoed, pending, pendingByRk, pendingIds, edits, now, index, addPending, dropPending, remember, markDirty, setServer, pendingView, goneAfter, enqueue, flush: () => void flush(), landed: () => { saveCache(); wake() }, onQueue, keyOf, rk, same })
      for (const [entry, outcome] of turnedAway) {
        entry.parked = false
        if (pending.includes(entry)) made.turnedAway(entry, outcome)
      }
      for (const tell of unheard.splice(0)) tell(made)
      if (turnedAway.size) void flush()
      turnedAway.clear()
      return made
    },
    stop() {
      retry.stop()
      keeper?.stop()
      stopped = true
      for (const end of [...asking]) end(STOPPED)
      clearTimeout(derivedTimer)
      if (cacheTimer) clearTimeout(cacheTimer)
      cacheTimer = null
      source?.close()
      source = null
      streaming = false
      unwatch?.()
      unsubscribe?.()
      setStatus('stopped')
    },
    get status(): SyncStatus {
      return status
    },
    get cursor() {
      return cursor
    },
    pendingCount: () => pending.length,
    waiting: () => pending.filter(e => !e.quiet || e.again).flatMap(e => {
      const did = e.list && stillDone(e, e.list)
      const before = server.get(e.rk)?.data ?? null
      const issue = e.m.collection === 'activity' ? e.m.data?.['issue'] ?? before?.['issue'] : null
      const id = e.list?.part?.issue ?? (typeof issue === 'string' ? issue : e.m.id)
      if (!did && typeof issue === 'string') {
        const line = { ...before, ...e.m.data, id: e.m.id }
        const change = listChange(before ? [{ ...before, id: e.m.id }] : [], e.m.op === 'delete' ? [] : [line])
        return waitingAs(e.m.collection, id, { value: change.added }, null, before?.['kind'] === 'comment' ? change.gone : [], change.changed)
      }
      return did ? waitingAs(e.m.collection, id, { value: did.added }, null, did.gone, did.changed) : waitingAs(e.m.collection, id, e.m.data, before)
    }),
    endsWithPage: (): boolean => pending.some(e => (!e.quiet || e.again) && e.m.collection !== ORDER) && !keeper?.keepsAll(),
    get unreachable() {
      return unreachable
    },
    onQueue,
    onStatus(fn: (status: SyncStatus) => void) {
      statusListeners.add(fn)
      return () => statusListeners.delete(fn)
    },
    onConflict(collection: string, fn: (conflict: Conflict) => void) {
      conflictHandlers.set(collection, fn)
      const waiting = unresolved.filter(c => c.collection === collection)
      for (const c of waiting) {
        unresolved.splice(unresolved.indexOf(c), 1)
        fn(c)
      }
      return () => {
        if (conflictHandlers.get(collection) === fn) conflictHandlers.delete(collection)
      }
    },
    unresolvedConflicts: () => [...unresolved],
    reviewField: (collection: 'projects' | 'factoryPhases', id: string, field: 'name' | 'summary', base: string, mine: string) =>
      keeper?.reviewField(mutationId(), { op: 'patch', collection, id, data: { [field]: mine } }, { [field]: base }) ?? false,
    answerKept: (id: string, use: boolean, record?: NewNumber) => keeper?.answer(id, use, record),
    revOf,
    held: (collection: string, id: string): HeldCopy | null => copyOf(held.get(rk(collection, id))),
    undone: (collection: string, id: string): HeldCopy | null => copyOf(undone.get(rk(collection, id))),
    pin(collection: string, id: string, shown?: Data | null) {
      const k = rk(collection, id)
      if (pins.has(k)) return
      const data = pendingView(k)
      if (!data) return
      const base = strictOf(collection, { ...data, ...shown })
      const hold = held.get(k)
      const shownHeld = hold && Object.entries(hold.fields).every(([f, value]) => !(shown && f in shown) || same(value, shown[f]))
      pins.set(k, { base, madeOn: revHolding(k, collection, base), saw: shownHeld ? hold.hold : 0 })
    },
    arm(collection: string, id: string, fields: Data) {
      const k = rk(collection, id)
      const pin = pins.get(k)
      if (!pin) return
      const view = pendingView(k)
      pin.armed = (STRICT[collection] ?? []).some(f => f in fields && !same(view?.[f], fields[f]))
    },
    unpin(collection: string, id: string) {
      pins.delete(rk(collection, id))
    },
    parked(collection: string, id: string): Data {
      const data: Data = {}
      for (const e of pendingByRk.get(rk(collection, id)) ?? []) if (e.parked && e.m.data) Object.assign(data, e.m.data)
      return data
    },
    answering(collection: string, id: string): boolean {
      return (pendingByRk.get(rk(collection, id)) ?? []).some(e => e.sent)
    },
    restore(collection: string, id: string, fields: Data, sent: Data[] = [], baseRev = 0): boolean {
      const k = rk(collection, id)
      const before = pendingView(k)
      if (!before) return false
      for (const text of sent) sentText(collection, id, text, baseRev, held.get(k)?.hold ?? holds + 1)
      keep(k, collection, id, fields, before)
      const entry = held.get(k)
      if (entry) entry.restored = true
      const key = keyOf(collection, id)
      if (key) markDirty(key)
      return held.has(k)
    },
    gone(collection: string, id: string): boolean {
      const k = rk(collection, id)
      if (pendingByRk.get(k)?.length) return false
      const record = server.get(k)
      return record ? !!record.deleted : complete
    },
    copy(collection: string, id: string): { data: Data | null; rev: number } | null {
      const record = server.get(rk(collection, id))
      return record && !record.deleted ? { data: record.data, rev: record.rev } : null
    },
    current(collection: string, id: string): { data: Data | null; rev: number } {
      const k = rk(collection, id)
      return { data: view(k), rev: revOf(collection, id) }
    },
    onRecord(collection: string, id: string, fn: () => void) {
      const k = rk(collection, id)
      recordListeners.set(k, new Set([...recordListeners.get(k) ?? [], fn]))
      return () => void recordListeners.get(k)?.delete(fn)
    },
    release,
    onHeld(fn: (collection: string, id: string, edited: boolean) => void) {
      heldListeners.add(fn)
      return () => heldListeners.delete(fn)
    },
    onRefused(fn: (m: Mutation, reason: string | undefined, info: RefusedInfo) => void) {
      refusedListeners.add(fn)
      return () => void refusedListeners.delete(fn)
    },
    reached(collection: string, id: string, rev: number): Promise<void> {
      if (revOf(collection, id) >= rev) return Promise.resolve()
      return new Promise<void>(resolve => revWaiters.add({ collection, id, rev, resolve }))
    },
    busy,
    closing,
    landing,
    sentText,
    mayLand,
    moveOnNow,
    typing: (collection: string, id: string): boolean => pins.has(rk(collection, id)),
    whenChecked: (): Promise<void> | null => (checked ? null : new Promise(resolve => checkWaiters.add(resolve))),
    idle(): Promise<void> {
      if (!busy()) return Promise.resolve()
      return new Promise<void>(resolve => idleWaiters.add(resolve))
    },
  }
}

export type Client = ReturnType<typeof createClient>
