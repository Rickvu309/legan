import type { SyncedKey } from '../../../../shared/index.ts'
import type { AppState } from '../store.ts'
import type { EnqueueOptions, Mutation, Outcome, PendingEntry } from './client.ts'
import { fingerprint, isLong } from './fingerprint.ts'
import { ASKED, ORDER, TOGETHER } from './keys.ts'
import { changedList, doesNothing, entriesOf, fieldsAfter, linesOf, listChange, ownEdit, saidIn, unsaid, withoutGone, withoutText } from './lists.ts'
import type { Entry, EntryEdit, ListChange, Said } from './lists.ts'
import { belongsTo, groupOf, isKeptIssue, isNewIssue, namedIn, renumbered, staying, withoutIssue } from './newIssues.ts'
import type { Change, Data, ServerRecord } from './records.ts'
import { FORMAT, KEPT_PREFIX, isData, isFull, isKept, mostFor, putText } from './stored.ts'
import type { AskKind, AskedChange, KeptChange, Unsaid } from './stored.ts'

export { FORMAT, KEPT_PREFIX, isKept } from './stored.ts'

export type Edit = { k: string; data: Data; at: number }

export type Queue = {
  server: Map<string, ServerRecord>
  echoed: Map<string, ServerRecord>
  pending: PendingEntry[]
  pendingByRk: Map<string, PendingEntry[]>
  pendingIds: Set<string>
  edits: Edit[]
  now: () => number
  index(key: SyncedKey, k: string): void
  addPending(entry: PendingEntry): void
  dropPending(entry: PendingEntry, applied?: boolean): void
  remember(id: string): void
  markDirty(key: SyncedKey): void
  setServer(record: ServerRecord): boolean
  pendingView(k: string, until?: PendingEntry | null): Data | null
  goneAfter(entry: PendingEntry): string[]
  enqueue(key: SyncedKey, change: Change, options?: EnqueueOptions): void
  flush(): void
  landed(): void
  onQueue(fn: (change?: { added?: PendingEntry; dropped?: PendingEntry }) => void): () => void
  keyOf(collection: string, id: string): SyncedKey | null
  rk(collection: string, id: string): string
  same(a: unknown, b: unknown): boolean
}

type KeptStorage = Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem' | 'removeItem'>

type Lock = { name: string } | null

export type KeptLocks = { request(name: string, options: { ifAvailable?: boolean }, work: (lock: Lock) => unknown): Promise<unknown> }

export type KeptOptions = {
  storage: KeptStorage
  account: string
  locks?: KeptLocks | null | undefined
  tell?: (asks: AskedChange[]) => void
  tab?: string
  watch?: (fn: (key: string) => void) => () => void
  onFull?: () => void
  delay?: number
  later?: (fn: () => void, ms: number) => () => void
}

export type NewNumber = string | ((team: string | null, from: string) => string)

export type Keeper = ReturnType<typeof keepChanges>

export const OLD_MS = 7 * 24 * 60 * 60 * 1000
const REFITS = 20
const HISTORY = 5
const HISTORY_KEPT = 50
const GONE: readonly string[] = ['deleted', 'not_found']
const LIST = 'activity'
const NOTES: readonly string[] = [LIST, 'auditLog']
const BOOKKEEPING: readonly string[] = ['updated', 'updatedAt', 'touched', 'saved', 'viewed', 'changedAt', 'finishedAt']
const EMPTY = JSON.stringify({ format: FORMAT, changes: [] }).length
const BYTES = new TextEncoder()

type Size = { chars: number; bytes: number }

const short = (value: unknown): unknown => (isLong(value) ? { long: fingerprint(value) } : value)

const shortened = new WeakMap<Data, Data>()

function shorten(data: Data): Data {
  const known = shortened.get(data) ?? Object.fromEntries(Object.entries(data).map(([f, value]) => [f, short(value)]))
  shortened.set(data, known)
  return known
}

const hasLong = (data: Data): boolean => Object.values(data).some(isLong)

const isList = ({ collection, data }: { collection: string; data?: Data | undefined }): boolean =>
  collection === LIST && Array.isArray(data?.['value'])

const isNew = (kept: KeptChange): boolean => kept.op === 'put' && !isList(kept)

function keeps(change: Change, fresh: boolean): boolean {
  if (change.op === 'delete') return false
  if (isList(change)) return change.op === 'put'
  if (change.op === 'put') return fresh && (change.collection in ASKED || NOTES.includes(change.collection))
  return Object.keys(change.data).some(f => ASKED[change.collection]?.includes(f))
}

const goneOf = ({ gone }: KeptChange): string[] => (Array.isArray(gone) ? gone.filter(id => typeof id === 'string') : [])

const editsOf = ({ changed }: KeptChange): EntryEdit[] => changed ?? []

const didOf = (kept: KeptChange): ListChange => {
  const own = new Set(editsOf(kept).flatMap(linesOf).map(({ id }) => id))
  return { added: entriesOf(kept.data).filter(({ id }) => !own.has(id)), gone: goneOf(kept), changed: editsOf(kept) }
}

const isPart = (kept: KeptChange): kept is KeptChange & { changed: EntryEdit[] } => kept.op === 'patch' && !!kept.changed?.length

const plainOf = ({ apart, ask, ...item }: KeptChange): KeptChange => ({ ...item, ...(ask && !(apart && !item.changed) && { ask }) })

const targetOf = (kept: KeptChange): string => (isPart(kept) ? kept.changed[0]!.id : kept.record)

const partsOf = (kept: KeptChange): string[] => ['text', 'edited', 'replies', 'reactions'].filter(field => editsOf(kept).some(({ to }) => field in to))

const waitsForAnswer = (kept: KeptChange): boolean => !!kept.ask && !kept.changed && !kept.apart

function keepOf(id: string, at: number, change: Change & { op: 'put' | 'patch' }, before: Data | null): KeptChange {
  const kept = { id, turn: 0, at, op: change.op, collection: change.collection, record: change.id }
  if (isList(change)) return { ...kept, data: { value: listChange(entriesOf(before), entriesOf(change.data)).added }, from: {} }
  return { ...kept, data: change.data, from: Object.fromEntries(Object.keys(change.data).filter(f => before?.[f] !== undefined).map(f => [f, short(before![f])])) }
}

const saysNothing = (kept: KeptChange): boolean => isList(kept) && !entriesOf(kept.data).length && !goneOf(kept).length && !editsOf(kept).length

const sentId = (kept: KeptChange): string => (kept.turn ? `${kept.id}.${kept.turn}` : kept.id)

const fieldsOf = (kept: KeptChange): string[] => Object.keys(kept.data).filter(f => !BOOKKEEPING.includes(f))

function replaces(next: KeptChange, last: KeptChange): boolean {
  return next.op === 'patch' && last.op === 'patch' && !next.turn && !last.turn && next.collection === last.collection && next.record === last.record && hasLong(last.data) && fieldsOf(last).every(f => f in next.data)
}

const inPlaceOf = (next: KeptChange, last: KeptChange): KeptChange => ({ ...next, from: { ...next.from, ...last.from }, own: [...last.own ?? [], shorten(last.data)].slice(-HISTORY_KEPT) })

function decidedBy(kept: KeptChange, field: string): string {
  const group = TOGETHER[kept.collection]
  return group?.fields.includes(field) && group.by in kept.data ? group.by : field
}

const asked = (kept: KeptChange): boolean => kept.collection in ASKED

const THERE = 'there'
const WRITTEN_WITH_MS = 1000

const writtenWith = (note: KeptChange, change: KeptChange): boolean => NOTES.includes(note.collection) && !goneOf(note).length && change.op === 'patch' && (note.record === change.record || note.data['issue'] === change.record) && Math.abs(note.at - change.at) < WRITTEN_WITH_MS

const about = (kept: KeptChange, record: string): boolean => kept.record === record || [kept.data['issue'], kept.data['parent']].includes(record)

function renamed(kept: KeptChange, from: string, to: string): KeptChange {
  const swap = (value: unknown): unknown => {
    if (typeof value === 'string') return value === from ? to : value.split(' ').map(word => (word === from ? to : word)).join(' ')
    if (Array.isArray(value)) return value.map(swap)
    return isData(value) ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, swap(v)])) : value
  }
  const words = NOTES.includes(kept.collection)
  const data = words ? (swap(kept.data) as Data) : Object.fromEntries(Object.entries(kept.data).map(([k, v]) => [k, v === from ? to : v]))
  return { ...kept, record: kept.record === from ? to : kept.record, data, ...(kept.changed && { changed: swap(kept.changed) as EntryEdit[] }) }
}

const laterTimer = (fn: () => void, ms: number) => {
  const timer = setTimeout(fn, ms)
  return () => clearTimeout(timer)
}

function newKeys(fn: (key: string) => void) {
  const hear = (event: StorageEvent) => {
    if (event.key && event.oldValue === null && event.newValue !== null) fn(event.key)
  }
  globalThis.addEventListener?.('storage', hear)
  return () => globalThis.removeEventListener?.('storage', hear)
}

export function keepChanges(queue: Queue, { storage, account, locks = null, tell = () => {}, tab = crypto.getRandomValues(new Uint32Array(3)).join('-'), watch = newKeys, onFull = () => {}, delay = 300, later = laterTimer }: KeptOptions) {
  const { server, echoed, pending, pendingByRk, pendingIds, edits, now, index, addPending, dropPending, remember, markDirty, setServer, pendingView, goneAfter, enqueue, flush: send, landed, keyOf, rk, same } = queue
  const prefix = `${KEPT_PREFIX}${account}.`
  const mine = prefix + tab
  const items = new Map<PendingEntry, KeptChange | null>()
  const over = new Set<PendingEntry>()
  const times = new WeakMap<PendingEntry, number>()
  let written = ''
  let cancel: (() => void) | null = null
  let stopped = false
  let release: (() => void) | null = null
  const asks: KeptChange[] = []
  const standsFor = new Map<string, string[]>()
  const owed = new Set<string>()
  let full = false
  let saidFull = false

  function beforeOf(entry: PendingEntry): Data | null {
    let before = isNewIssue(entry) ? null : entry.made ? entry.made.over : server.get(entry.rk)?.deleted ? null : server.get(entry.rk)?.data ?? null
    if (!entry.made && !isNewIssue(entry)) for (const e of pendingByRk.get(entry.rk) ?? []) {
      if (e === entry) break
      if (e.apart?.[e.m.id]) continue
      before = e.m.op === 'delete' ? null : e.m.op === 'put' ? e.m.data : before && { ...before, ...e.m.data }
    }
    return before
  }

  function itemOf(entry: PendingEntry): KeptChange | null {
    const known = items.get(entry)
    if (known !== undefined) return known && entry.list && known.turn !== entry.list.turn ? { ...known, turn: entry.list.turn } : known
    const before = beforeOf(entry)
    const { mutationId, op, collection, id, data } = entry.m
    const edits = entry.list && collection === LIST ? entry.list.did.changed.flatMap(edit => ownEdit(edit, short) ?? []) : []
    if (entry.list && !entry.list.did.added.length && !entry.list.did.gone.length && !edits.length) {
      items.set(entry, null)
      return null
    }
    if (entry.list?.part && edits.length) {
      const item: KeptChange = { id: mutationId, turn: 0, at: entry.made?.at ?? now(), op: 'patch', collection, record: entry.list.part.issue, data: { value: edits.flatMap(linesOf) }, from: {}, changed: edits, ask: 'refused' }
      items.set(entry, item)
      return item
    }
    const change = { op, collection, id, data: entry.list ? { value: entry.list.did.added } : data } as Change
    const item = entry.back ? collection in ASKED || entry.instead ? { ...keepOf(mutationId, entry.made?.at ?? now(), change as Change & { op: 'put' }, entry.instead ? null : before), rev: entry.m.baseRev! } : null : !entry.quiet && change.op !== 'delete' && keeps(change, !before) ? keepOf(mutationId, entry.made?.at ?? now(), change, before) : null
    if (item && entry.list?.did.gone.length) item.gone = entry.list.did.gone
    if (item && edits.length) Object.assign(item, { data: { value: [...entry.list!.did.added, ...edits.flatMap(linesOf)] }, changed: edits, ask: 'refused' })
    items.set(entry, item)
    return item
  }

  function leftOf(entry: PendingEntry, item: KeptChange): KeptChange {
    if (!isList(item)) return item
    const gone = new Set(goneAfter(entry))
    if (!gone.size) return item
    const changed = editsOf(item).filter(({ id }) => !gone.has(id))
    const cut = new Set([...gone, ...editsOf(item).filter(edit => !changed.includes(edit)).flatMap(linesOf).map(({ id }) => id)])
    const { changed: _changed, ask: _ask, ...rest } = item
    return { ...(changed.length ? { ...item, changed } : item.changed ? rest : item), data: { value: entriesOf(item.data).filter(one => !cut.has(one.id)) } }
  }

  function issueOf(entry: PendingEntry, id: string): PendingEntry | null {
    return pending.find(issue => isNewIssue(issue) && issue.m.id === id && belongsTo(entry, issue)) ?? null
  }

  function apartOf(entry: PendingEntry, item: KeptChange, made: Map<string, PendingEntry[]>): Record<string, string> {
    const names = new Set(namedIn({ collection: item.collection, id: item.record, data: item.data }))
    if (isKeptIssue(item)) names.delete(item.record)
    return Object.fromEntries([...names].flatMap(id => {
      const named = (made.get(id) ?? []).filter(issue => issue !== entry)
      if (named.every(issue => belongsTo(entry, issue))) return []
      const own = named.find(issue => belongsTo(entry, issue))
      return [[id, own ? itemOf(own)?.id ?? own.m.mutationId : THERE]]
    }))
  }

  function markedOf(entry: PendingEntry, item: KeptChange, made: Map<string, PendingEntry[]>): KeptChange {
    const apart = apartOf(entry, item, made)
    return Object.keys(apart).length ? { ...item, apart, ...(!isNew(item) && { ask: 'refused' as const }) } : item
  }

  function wholeOf(entry: PendingEntry): KeptChange {
    const { mutationId, collection, id, data } = entry.m
    const op = isNewIssue(entry) || (entry.m.op === 'put' && collection !== 'issues') ? 'put' : 'patch'
    return leftOf(entry, itemOf(entry) ?? keepOf(mutationId, times.get(entry) ?? now(), { op, collection, id, data: data! }, beforeOf(entry)))
  }

  function savedAt(key: string): (Data & { changes: unknown[] }) | null {
    try {
      const saved: unknown = JSON.parse(storage.getItem(key) ?? 'null')
      return isData(saved) && saved['format'] === FORMAT && Array.isArray(saved['changes']) ? { ...saved, changes: saved['changes'] } : null
    } catch {
      return null
    }
  }

  const read = (key: string): KeptChange[] => savedAt(key)?.changes.filter(isKept) ?? []

  function write(changes: KeptChange[]): boolean {
    const text = changes.length ? JSON.stringify({ format: FORMAT, changes }) : ''
    if (text === written) return true
    try {
      if (text) putText(storage, account, mine, text)
      else storage.removeItem(mine)
      written = text
      return true
    } catch (error) {
      full = isFull(error)
      return false
    }
  }

  function deletes(entry: PendingEntry, item: KeptChange, from: PendingEntry): boolean {
    const { collection, id } = entry.m
    const isIn = item.collection === collection && item.record === id
    const isNote = NOTES.includes(item.collection) && (item.record === id || item.data['issue'] === id)
    return (isIn || isNote) && issueOf(entry, id) === issueOf(from, id)
  }

  function waiting(): KeptChange[] {
    let list: ({ item: KeptChange; from: PendingEntry } | null)[] = []
    const lastAt = new Map<string, number>()
    let dirty = false
    const key = (item: Pick<KeptChange, 'collection' | 'record'>) => `${item.collection}\0${item.record}`
    const made = Map.groupBy(pending.filter(isNewIssue), issue => issue.m.id)
    standsFor.clear()
    for (const e of pending) {
      if (e.m.op === 'delete') {
        const { collection, id } = e.m
        const issue = collection === 'issues' ? issueOf(e, id) : null
        const live = list.filter((one): one is { item: KeptChange; from: PendingEntry } => one !== null)
        const next = issue
          ? live.flatMap(one => (issueOf(one.from, id) === issue ? withoutIssue([one.item], id).map(item => ({ ...one, item })) : [one]))
          : live
        list = next.filter(one => !deletes(e, one.item, one.from))
        dirty = true
      } else if (!over.has(e)) for (const item of [itemOf(e) ?? []].flat().map(one => leftOf(e, one)).filter(one => !saysNothing(one)).map(one => markedOf(e, one, made))) {
        if (dirty) {
          lastAt.clear()
          for (let i = 0; i < list.length; i++) {
            const one = list[i]
            if (one) lastAt.set(key(one.item), i)
          }
          dirty = false
        }
        const k = key(item)
        const last = item.op === 'patch' ? (lastAt.get(k) ?? -1) : -1
        const prev = last >= 0 ? list[last] : null
        if (prev && same(item.apart, prev.item.apart) && replaces(item, prev.item)) {
          list[last] = null
          standsFor.set(item.id, [prev.item.id, ...(standsFor.get(prev.item.id) ?? [])])
          lastAt.set(k, list.length)
          list.push({ item: inPlaceOf(item, prev.item), from: e })
        } else {
          lastAt.set(k, list.length)
          list.push({ item, from: e })
        }
      }
    }
    return list.flatMap(one => (one ? [one.item] : []))
  }

  function save(): boolean {
    cancel?.()
    cancel = null
    if (stopped) return false
    const changes = [...asks, ...waiting()]
    const all = write(changes)
    if (all) for (const key of owed) shed(key)
    const kept = all || addWhatFits(changes)
    if (!kept && full && !saidFull) onFull()
    saidFull = !kept && full
    return kept
  }

  function addWhatFits(changes: KeptChange[]): boolean {
    const at = new Map(changes.flatMap((item, i) => [item.id, ...(standsFor.get(item.id) ?? [])].map(id => [id, i] as const)))
    const there = new Set([...owed].flatMap(read).map(({ id }) => id))
    const start = read(mine).filter(({ id }) => at.has(id))
    const most = mostFor(storage, account, mine)
    const kept = storage.getItem(mine)?.length ?? 0
    if (!write(start)) return false
    const wasFull = full
    const had = storage.getItem(mine)?.length ?? 0
    const order = [...changes.filter(asked), ...changes.filter(item => !asked(item))]
    const texts = new Map<KeptChange, { text: string; bytes: number }>()
    const textOf = (item: KeptChange) => {
      const known = texts.get(item)
      if (known) return known
      const text = JSON.stringify(item)
      const fresh = { text, bytes: BYTES.encode(text).length }
      texts.set(item, fresh)
      return fresh
    }
    const sizeOf = (list: KeptChange[]) => list.reduce((all, item) => ({ chars: all.chars + textOf(item).text.length, bytes: all.bytes + textOf(item).bytes }), { chars: 0, bytes: 0 })
    const whole = sizeOf(changes)
    const fitted: Size[] = []
    const refused: (Size & { full: boolean })[] = []
    if (changes.length && EMPTY + whole.chars + changes.length - 1 <= Math.max(most, kept)) refused.push({ chars: EMPTY + whole.chars + changes.length - 1, bytes: EMPTY + whole.bytes + changes.length - 1, full })

    function choose(until = Infinity) {
      const places = new Map<number, KeptChange[]>()
      for (const item of start) places.set(at.get(item.id)!, [...(places.get(at.get(item.id)!) ?? []), item])
      const lost = new Map<unknown, KeptChange[]>()
      const hopes: (Size & { step: number })[] = []
      const hoped = { chars: 0, bytes: 0 }
      let inOrder = start.every((item, i) => !i || at.get(start[i - 1]!.id)! <= at.get(item.id)!)
      let added = false
      let count = start.length
      let sum = sizeOf(start)
      let held = had
      let least = Infinity
      let said = wasFull
      for (const [step, item] of order.entries()) {
        const place = at.get(item.id)!
        const before = places.get(place) ?? []
        const less = sizeOf(before)
        const more = textOf(item).text.length - less.chars
        if (there.has(item.id)) continue
        const next = { chars: sum.chars + more, bytes: sum.bytes + textOf(item).bytes - less.bytes }
        const size = { chars: EMPTY + next.chars + count - before.length, bytes: EMPTY + next.bytes + count - before.length }
        let fits = more < least && ![item.record, item.data['issue'], item.data['parent']].some(record => lost.get(record)?.some(issue => (item.apart?.[issue.record] ?? issue.id) === issue.id))
        if (fits && !(inOrder && before.length === 1 && textOf(before[0]!).text === textOf(item).text)) {
          const no = refused.findLast(one => size.chars >= one.chars && size.bytes >= one.bytes)
          if (size.chars > held && size.chars > most) [fits, said] = [false, true]
          else if (no) [fits, said] = [false, no.full]
          else if (!fitted.some(one => size.chars <= one.chars && size.bytes <= one.bytes)) {
            if (size.chars >= hoped.chars && size.bytes >= hoped.bytes) hopes.push({ ...size, step })
            hoped.chars = Math.max(hoped.chars, size.chars)
            hoped.bytes = Math.max(hoped.bytes, size.bytes)
          }
          if (fits) held = size.chars
        }
        if (fits) {
          places.set(place, [item])
          sum = next
          count += 1 - before.length
          inOrder = added = true
          if (step === until) break
          continue
        }
        least = Math.min(least, Math.max(more, 1))
        if (!before.length && isNew(item)) lost.set(item.record, [...(lost.get(item.record) ?? []), item])
      }
      const size = { chars: EMPTY + sum.chars + count - 1, bytes: EMPTY + sum.bytes + count - 1 }
      return { places, hopes, said, size, list: added ? [...places].sort(([a], [b]) => a - b).flatMap(([, items]) => items) : start }
    }

    let stride = refused.length ? 1 : Infinity
    for (;;) {
      const all = choose()
      const nth = Math.min(stride, all.hopes.length) - 1
      const hope = all.hopes[nth]
      const { list, size } = hope ? choose(hope.step) : all
      if (!write(list)) {
        refused.push({ ...size, full })
        stride = (Math.max(nth, 0) >> 1) + 1
      } else if (hope) {
        fitted.push(size)
        stride *= 2
      } else {
        full = all.said
        return changes.every((item, i) => there.has(item.id) || (at.get(item.id) === i && !!all.places.get(i)?.some(one => one.id === item.id && same(one, item))))
      }
    }
  }

  function shed(key: string) {
    const saved = savedAt(key)
    if (!saved) return
    const unread = saved.changes.filter(change => !isKept(change))
    try {
      if (unread.length) storage.setItem(key, JSON.stringify({ ...saved, changes: unread }))
      else storage.removeItem(key)
      owed.delete(key)
    } catch {}
  }

  const keepsWhole = (entry: PendingEntry): boolean => over.has(entry) || (!!itemOf(entry) && (!entry.list || entry.list.did.changed.every(edit => !!ownEdit(edit, short)))) || (!!entry.list && doesNothing(withoutGone(entry.list.did, goneAfter(entry))))

  function keepsAll(): boolean {
    const changes = pending.filter(e => (!e.quiet || e.again) && e.m.collection !== ORDER)
    return changes.every(keepsWhole) && save()
  }

  function note() {
    if (!stopped && !cancel) cancel = later(save, delay)
  }

  function copyOf(item: KeptChange): Data | null {
    const copy = server.get(rk(item.collection, item.record))
    return copy && !copy.deleted ? copy.data : null
  }

  const say = () => tell(asks.map(item => ({ id: item.id, collection: item.collection, record: item.record, kind: item.ask!, mine: item.data, theirs: item.said ? null : copyOf(item), ...(item.said && { said: item.said }), ...(item.ask === 'taken' && isKeptIssue(item) && item.follow && { stays: staying(item.follow, item.record) }) })))

  const history = new Map<string, { at: number; value: unknown }[]>()
  const madeOf = (k: string, field: string) => history.get(`${k}\n${field}`) ?? []

  function made(k: string, data: Data, at: number) {
    for (const [field, value] of Object.entries(data)) {
      if (BOOKKEEPING.includes(field)) continue
      const known = madeOf(k, field)
      if (!known.some(one => one.at === at)) history.set(`${k}\n${field}`, [...known, { at, value }].sort((a, b) => b.at - a.at).slice(0, HISTORY))
    }
  }

  const newerEdit = (item: KeptChange, field: string): boolean => madeOf(rk(item.collection, item.record), decidedBy(item, field)).some(one => one.at > item.at)

  const newest = (issue: string, list: readonly KeptChange[]): KeptChange[] => list.flatMap(item => {
    const isMine = item.collection === 'issues' && (item.record === issue || list.some(one => isKeptIssue(one) && one.record === item.record))
    const data = item.op === 'patch' && !isMine ? Object.fromEntries(Object.entries(item.data).filter(([f]) => !newerEdit(item, f))) : item.data
    return Object.keys(data).length ? [{ ...item, data }] : []
  })

  function fits(item: KeptChange, given: string, copy: Data): boolean {
    const field = decidedBy(item, given)
    return [item.from, ...item.own ?? []].some(known => same(short(copy[field]), short(known[field]))) || same(copy[field], item.data[field]) || madeOf(rk(item.collection, item.record), field).some(one => one.at < item.at && same(one.value, copy[field]))
  }

  function toSend(item: KeptChange, record: ServerRecord | undefined): { data: Data; baseRev: number } {
    const copy = record && !record.deleted ? record.data : null
    if (isNew(item) || !record || !copy) return { data: item.data, baseRev: 0 }
    return { data: item.data, baseRev: fieldsOf(item).every(f => fits(item, f, copy)) ? record.rev : 0 }
  }

  const inQuestion = (id: string): boolean => asks.some(a => [a, ...(a.follow ?? [])].some(x => x.id === id || x.id === `${id}.ask`))

  function ask(item: KeptChange, kind: AskKind) {
    const known = asks.find(a => a.id === item.id)
    if (known) known.data = { ...known.data, ...item.data }
    else asks.push({ ...plainOf(item), ask: kind })
    note()
    say()
  }

  const told = new Set<string>()

  const namesOf = (files: unknown): string => (Array.isArray(files) ? files.flatMap(file => (typeof file === 'string' ? [file] : isData(file) && typeof file['name'] === 'string' ? [file['name']] : [])).join(', ') : '')

  function tellSaid(entry: PendingEntry, said: Said[], why: Unsaid['why']) {
    const list = pendingByRk.get(entry.rk) ?? []
    const later = list.slice(list.indexOf(entry) + 1).flatMap(e => (e.list ? [e.list.did] : []))
    if (list.slice(list.indexOf(entry) + 1).some(e => e.m.op === 'delete')) return
    for (const one of unsaid(said, later)) {
      if (told.has(one.entry.id)) continue
      if (one.what === 'comment') told.add(one.entry.id)
      tellOne({ id: entry.list!.id, collection: entry.m.collection, record: entry.list!.part?.issue ?? entry.m.id }, one, why)
    }
  }

  function tellOne({ id: list, collection, record }: Pick<KeptChange, 'id' | 'collection' | 'record'>, { what, entry: { id, text, attach } }: Said, why: Unsaid['why']) {
    const words = String(text ?? '').trim()
    const data = { value: [{ id, kind: 'comment', text: words, ...(!words && { files: namesOf(attach) }) }] }
    ask({ id: `${list}:${id}`, turn: 0, at: now(), op: 'put', collection, record, data, from: {}, said: { what, why } }, why === 'deleted' ? 'gone' : 'refused')
  }

  function inUse(item: KeptChange): boolean {
    const k = rk(item.collection, item.record)
    const copy = server.get(k)
    return (!!copy && !copy.deleted) || (pendingByRk.get(k) ?? []).some(isNewIssue)
  }

  function withoutWords(item: KeptChange, off: ReadonlySet<string>): KeptChange {
    if (!off.size) return item
    const changed = editsOf(item).flatMap(edit => (off.has(edit.id) ? withoutText(edit) ?? [] : [edit]))
    const { changed: _changed, ask: _ask, ...rest } = item
    return { ...rest, ...(changed.length && { changed, ask: 'refused' as const }), data: { value: entriesOf(item.data).filter(({ id }) => !off.has(id)) } }
  }

  function besideTyped(item: KeptChange): KeptChange {
    if (isPart(item)) return item
    const typed = (pendingByRk.get(rk(item.collection, item.record)) ?? []).filter(e => !e.again).flatMap(e => (e.list?.did.changed ?? []).filter(({ from, to }) => !same(from['text'], to['text'])).map(({ id, to }) => ({ id, text: to['text'], at: itemOf(e)?.at })))
    const off = new Set<string>()
    for (const { id, to } of editsOf(item)) {
      const last = typed.findLast(one => one.id === id)
      if (!last || to['text'] === undefined) continue
      off.add(id)
      if (!(item.at < (last.at ?? 0)) && !same(to['text'], last.text)) tellOne(item, { what: 'edit', entry: to }, 'edited')
    }
    return withoutWords(item, off)
  }

  function overtaken(entry: PendingEntry): EntryEdit[] {
    if (!entry.again || !entry.list || entry.list.part) return []
    const there = new Map(entriesOf(pendingView(entry.rk, entry)).map(one => [one.id, one]))
    const list = pendingByRk.get(entry.rk) ?? []
    const own = list.slice(list.indexOf(entry)).flatMap(e => e.list?.did.changed ?? [])
    return entry.list.did.changed.filter(({ id, from, to }) => {
      const now = there.get(id)
      return !!now && to['text'] !== undefined && !same(short(now['text']), short(from['text'])) && !own.some(one => one.id === id && same(one.to['text'], now['text']))
    })
  }

  function catchUp(entry: PendingEntry) {
    const off = overtaken(entry)
    if (!off.length) return
    tellSaid(entry, saidIn({ added: [], gone: [], changed: off }).filter(({ what }) => what === 'edit'), 'edited')
    const item = withoutWords(itemOf(entry)!, new Set(off.map(({ id }) => id)))
    items.set(entry, item)
    entry.list!.did = didOf(item)
    markDirty(entry.key)
    note()
  }

  function tellAlone(item: KeptChange) {
    if (isList(item)) {
      for (const one of saidIn(didOf(item))) tellOne(item, one, 'other')
    } else if (item.collection === LIST && item.data['kind'] === 'comment' && typeof item.data['issue'] === 'string') {
      tellOne({ ...item, record: item.data['issue'] }, { what: 'comment', entry: { ...item.data, id: item.record } }, 'other')
    } else if (asked(item)) ask(item, 'refused')
  }

  function adopt(list: KeptChange[]) {
    const keys = new Set<SyncedKey>()
    const issues = list.filter(item => !item.ask && isKeptIssue(item))
    const hidden = new Set(issues.filter((item, i) => inUse(item) || issues.findIndex(one => one.record === item.record) < i).map(item => item.id))
    const shownMine = (id: string): boolean => issues.some(item => item.record === id && !hidden.has(item.id)) || (pendingByRk.get(rk('issues', id)) ?? []).some(e => isNewIssue(e) && !e.apart?.[id])
    const here = (id: string | undefined): PendingEntry | undefined => (id && id !== THERE ? pending.find(e => isNewIssue(e) && itemOf(e)?.id === id) : undefined)
    const known = (id: string): boolean => id === THERE || issues.some(one => one.id === id) || !!here(id)
    const placeOf = (item: KeptChange, id: string): string | null => {
      const named = issues.filter(one => one.record === id)
      const issue = item.apart?.[id] ? named.find(one => one.id === item.apart![id]) : isKeptIssue(item) && item.record === id ? item : named.at(-1)
      if (issue) return hidden.has(issue.id) ? issue.id : null
      const own = here(item.apart?.[id])
      if (own) return own.apart?.[id] ?? null
      return shownMine(id) ? THERE : null
    }
    for (const kept of list) {
      const lost = Object.entries(kept.apart ?? {}).filter(([, own]) => !known(own)).map(([id]) => id)
      const [item] = lost.reduce<KeptChange[]>((left, id) => withoutIssue(left, id), [besideTyped(kept)])
      if (!item) {
        tellAlone(kept)
        continue
      }
      const key = keyOf(item.collection, item.record)
      const target = targetOf(item)
      const k = rk(item.collection, target)
      if (!key || saysNothing(item) || pendingIds.has(sentId(item)) || inQuestion(item.id)) continue
      const copy = server.get(k)?.data
      const isOnMine = (item.apart?.[item.record] ?? THERE) !== THERE
      if (item.ask && item.op === 'patch' && !isOnMine && copy && fieldsOf(item).every(f => same(copy[decidedBy(item, f)], item.data[decidedBy(item, f)]))) continue
      if (waitsForAnswer(item) || (item.op === 'patch' && !item.changed && now() - item.at > OLD_MS)) {
        ask(item, item.ask ?? 'old')
        continue
      }
      const own = Object.fromEntries(namedIn({ collection: item.collection, id: item.record, data: item.data }).flatMap(id => { const place = placeOf(item, id); return place ? [[id, place]] : [] }))
      const isOther = item.record in own
      if (item.op === 'patch' && !isOther && !item.changed) made(k, Object.fromEntries(fieldsOf(item).map(f => [f, item.data[f]])), item.at)
      const left = item.op === 'patch' ? fieldsOf(item).filter(f => isOther || !newerEdit(item, f)) : []
      const beaten = item.op === 'patch' && !left.length
      const data = item.op === 'patch' && !beaten && !isOther ? Object.fromEntries(Object.entries(item.data).filter(([f]) => !newerEdit(item, f))) : item.data
      const m = { mutationId: sentId(item), op: item.op, collection: item.collection, id: target, data: beaten ? {} : data, ...(item.rev !== undefined && { baseRev: item.rev }) } as Mutation
      remember(m.mutationId)
      const entry: PendingEntry = { m, rk: k, key, quiet: true, sent: false, parked: false, tries: 0, ...(item.rev === undefined ? { again: true } : { back: true }), ...(isList(item) && { list: { id: item.id, turn: item.turn, did: didOf(item), ...(isPart(item) && { part: { fields: partsOf(item), issue: item.record, rev: 0 } }) } }), ...(Object.keys(own).length > 0 && { apart: own }) }
      items.set(entry, plainOf({ ...item, data }))
      if (beaten) over.add(entry)
      addPending(entry)
      index(key, k)
      keys.add(key)
    }
    for (const key of keys) markDirty(key)
    queueMicrotask(send)
  }

  function waits(entry: PendingEntry): boolean {
    const item = itemOf(entry)
    if (!item) return false
    for (const e of pending) {
      if (e === entry) return false
      const other = e.again ? itemOf(e) : null
      if (other && ((isNew(other) && about(item, other.record) && (!isNewIssue(e) || belongsTo(entry, e))) || writtenWith(item, other))) return true
    }
    return false
  }

  function readyAgain(entry: PendingEntry) {
    const item = itemOf(entry)!
    const { data, baseRev } = over.has(entry) ? { data: item.data, baseRev: 0 } : toSend(item, server.get(entry.rk))
    entry.m = { mutationId: sentId(item), op: item.op, collection: item.collection, id: item.record, data, baseRev }
  }

  function nextTurn(entry: PendingEntry, data: Data) {
    items.set(entry, { ...itemOf(entry)!, data, turn: itemOf(entry)!.turn + 1 })
    entry.tries++
    entry.sent = false
    pendingIds.delete(entry.m.mutationId)
    readyAgain(entry)
    remember(entry.m.mutationId)
    pendingIds.add(entry.m.mutationId)
    note()
  }

  function takeAlong(entry: PendingEntry, goes: (item: KeptChange) => boolean): KeptChange[] {
    const along = pending.filter(e => e !== entry && !e.sent && !over.has(e) && !!itemOf(e) && goes(itemOf(e)!))
    const list = along.map(e => itemOf(e)!)
    for (const e of along) {
      dropPending(e)
      markDirty(e.key)
    }
    return list
  }

  function deletedAfter(entry: PendingEntry, gone = true): boolean {
    const list = pendingByRk.get(entry.rk) ?? []
    return list.slice(list.indexOf(entry) + 1).some(e => e.m.op === 'delete' || (gone && e.back))
  }

  function takeRest(entry: PendingEntry): KeptChange[] {
    const rest = (pendingByRk.get(entry.rk) ?? []).filter(e => e !== entry)
    for (const e of rest) dropPending(e)
    return rest.flatMap(e => (e.m.op === 'patch' ? [{ id: e.m.mutationId, turn: 0, at: now(), op: e.m.op, collection: e.m.collection, record: e.m.id, data: e.m.data, from: {} }] : []))
  }

  function askNumber(entry: PendingEntry, item: KeptChange, end: () => void) {
    const { deleted, entries, follow } = groupOf(entry, pending.filter(e => !over.has(e)), wholeOf)
    for (const e of entries) {
      dropPending(e)
      markDirty(e.key)
    }
    end()
    if (!deleted) ask({ ...item, ...(follow.length && { follow }) }, 'taken')
    else if (follow.length) carryOn(withoutIssue(follow, item.record))
  }

  function withoutIt(issue: PendingEntry) {
    const { id } = issue.m
    if (!isNewIssue(issue)) return
    for (const e of [...pending]) {
      if (e === issue || e.sent || e.m.op === 'delete' || !namedIn(e.m).includes(id) || !belongsTo(e, issue)) continue
      const item = itemOf(e)
      const [left] = withoutIssue([wholeOf(e)], id)
      markDirty(e.key)
      if (!left) {
        if (e.list) tellSaid(e, saidIn(e.list.did), 'other')
        dropPending(e)
        continue
      }
      if (item) items.set(e, left)
      e.m = { ...e.m, data: left.data }
      if (e.m.from) e.m.from = Object.fromEntries(Object.entries(e.m.from).filter(([f]) => f in left.data))
    }
  }

  function carryOn(list: readonly KeptChange[]) {
    for (const x of list) {
      const key = keyOf(x.collection, x.record)
      if (!key || saysNothing(x)) continue
      const k = rk(x.collection, targetOf(x))
      const view = pendingView(k)
      if (isPart(x) && view) {
        enqueue(key, { op: 'patch', collection: x.collection, id: targetOf(x), data: fieldsAfter(view, targetOf(x), didOf(x), partsOf(x)) }, { shown: view })
        markDirty(key)
        continue
      }
      const change = { op: isPart(x) ? 'put' : x.op, collection: x.collection, id: x.record, data: isList(x) ? { value: changedList(entriesOf(pendingView(rk(x.collection, x.record))), didOf(x)) } : x.data } as Change
      enqueue(key, change, isKeptIssue(x) ? { baseRev: 0 } : {})
      markDirty(key)
    }
    save()
    send()
  }

  function settleAgain(entry: PendingEntry, outcome: Outcome, past = false) {
    if (entry.list && outcome.status === 'refused') {
      tellSaid(entry, saidIn(entry.list.did), outcome.reason === 'too_large' ? 'long' : 'other')
      dropPending(entry)
      markDirty(entry.key)
      return
    }
    const item = itemOf(entry)!
    const end = (applied = false) => {
      dropPending(entry, applied)
      markDirty(entry.key)
    }
    if (outcome.status === 'applied') {
      const was = over.has(entry)
      const echo = echoed.get(entry.m.mutationId)
      end(true)
      if (!past || server.has(entry.rk)) setServer(outcome.record)
      else if (echo) setServer(echo)
      landed()
      const copy = server.get(entry.rk)?.data
      const back = Object.fromEntries(fieldsOf(item).flatMap(f => {
        const newest = madeOf(entry.rk, f).reduce((a, b) => (b.at > a.at ? b : a), { at: 0, value: undefined as unknown })
        const coming = (pendingByRk.get(entry.rk) ?? []).some(e => e.m.op !== 'delete' && f in e.m.data)
        return copy && !coming && newest.at > item.at && same(copy[f], item.data[f]) && !same(copy[f], newest.value) ? [[f, newest.value]] : []
      }))
      if (was && Object.keys(back).length) enqueue(entry.key, { op: 'patch', collection: item.collection, id: item.record, data: back })
      return
    }
    if (outcome.record) setServer(outcome.record)
    if (over.has(entry)) return end()
    const copy = server.get(entry.rk)
    const live = copy && !copy.deleted ? copy.data : null
    if (outcome.status === 'refused') {
      const gone = GONE.includes(outcome.reason ?? '')
      const deleted = deletedAfter(entry, gone)
      end()
      if (deleted) return
      if (asked(item)) ask(item, gone ? 'gone' : 'refused')
      else tellAlone(item)
      return
    }
    if (isNew(item)) {
      if (live && same(live, item.data)) return end(true)
      if (isKeptIssue(item)) return askNumber(entry, item, end)
      const deleted = deletedAfter(entry)
      const follow = [...takeAlong(entry, other => about(other, item.record)), ...takeRest(entry)]
      end()
      if (asked(item) && !deleted) ask({ ...item, ...(follow.length && { follow }) }, 'taken')
      return
    }
    if (deletedAfter(entry, !live)) return end()
    if (!live) {
      end()
      return ask(item, 'gone')
    }
    const off = fieldsOf(item).filter(f => !fits(item, f, live))
    const open = off.filter(f => !newerEdit(item, f))
    const rest = Object.fromEntries(Object.entries(item.data).filter(([f]) => !off.includes(f)))
    const more = fieldsOf({ ...item, data: rest }).length > 0 && entry.tries < REFITS
    const follow = more || !open.length ? [] : takeAlong(entry, other => writtenWith(other, item))
    if (more) nextTurn(entry, rest)
    else end()
    const askedFields = open.includes('status') && 'finishedAt' in item.data ? [...open, 'finishedAt'] : open
    if (open.length) ask({ ...item, ...(follow.length && { follow }), id: `${item.id}.ask`, data: Object.fromEntries(askedFields.map(f => [f, item.data[f]])) }, 'changed')
  }

  function answer(id: string, use: boolean, record?: NewNumber) {
    const at = asks.findIndex(a => a.id === id)
    if (at < 0) return
    const [item] = asks.splice(at, 1) as [KeptChange]
    note()
    say()
    const taken = item.ask === 'taken' && isKeptIssue(item)
    if (!use && taken) return carryOn(withoutIssue(item.follow ?? [], item.record))
    if (!use || item.ask === 'gone' || item.ask === 'refused') return
    const all = [item, ...(item.follow ?? [])]
    if (taken && typeof record === 'function') return carryOn(renumbered(all, record))
    const list = all.map(x => (typeof record === 'string' ? renamed(x, item.record, record) : x))
    carryOn(list)
  }

  function recordSeen(e: PendingEntry) {
    if (items.has(e)) return
    const item = itemOf(e)
    times.set(e, item?.at ?? e.made?.at ?? now())
    if (!e.quiet && e.m.op === 'patch') made(e.rk, e.m.data, times.get(e)!)
  }

  function seen(change?: { added?: PendingEntry; dropped?: PendingEntry }) {
    if (change) {
      if (change.added) recordSeen(change.added)
      if (change.dropped) {
        items.delete(change.dropped)
        over.delete(change.dropped)
      }
    } else {
      for (const e of pending) recordSeen(e)
      for (const e of items.keys()) if (!pendingIds.has(e.m.mutationId)) { items.delete(e); over.delete(e) }
    }
    for (const one of asks) if (one.ask === 'taken' && one.follow) one.follow = newest(one.record, one.follow)
    note()
  }

  function claim(key: string) {
    const text = storage.getItem(key)
    const saved = savedAt(key)
    if (stopped || text === null || !saved) return
    const changes = saved.changes.filter(isKept)
    if (!changes.length && saved.changes.length) return
    if (changes.length) adopt(changes)
    const own = storage.getItem(mine)
    shed(key)
    if (write([...asks, ...waiting()])) return
    try {
      if (own === null) storage.removeItem(mine)
      else storage.setItem(mine, own)
      storage.setItem(key, text)
    } catch {}
    written = own ?? ''
    owed.add(key)
    note()
  }

  for (const { k, data, at } of edits.splice(0)) made(k, data, at)
  const off = queue.onQueue(seen)
  seen()
  const others: string[] = []
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i)
    if (key?.startsWith(prefix) && key !== mine) others.push(key)
  }
  if (locks) void locks.request(mine, {}, () => new Promise<void>(resolve => { release = resolve })).catch(() => {})
  const wait = (key: string) => void locks?.request(key, {}, () => claim(key)).catch(() => {})
  const unwatch = watch(key => {
    if (!key.startsWith(prefix) || key === mine || others.includes(key)) return
    others.push(key)
    wait(key)
  })
  const taken = Promise.all(others.slice().map(key => {
    if (!locks) return claim(key)
    return locks.request(key, { ifAvailable: true }, lock => (lock ? claim(key) : wait(key))).catch(() => {})
  }))

  function elsewhere(except: readonly string[] = []): boolean {
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i)
      if (key?.startsWith(prefix) && key !== mine && !except.includes(key.slice(prefix.length)) && read(key).length) return true
    }
    return false
  }

  return {
    taken,
    elsewhere,
    save,
    keepsAll,
    waits,
    ready: readyAgain,
    settle: settleAgain,
    turnedAway(entry: PendingEntry, outcome: Outcome) {
      entry.again = true
      settleAgain(entry, outcome)
    },
    reviewField(id: string, change: Change & { op: 'patch' }, before: Data) {
      if (!stopped) ask(keepOf(id, now(), change, before), 'changed')
      return !stopped
    },
    answer,
    withoutIt,
    overtaken,
    catchUp,
    missed(entry: PendingEntry, record: ServerRecord | null) {
      const left = new Set(entry.list?.part && record?.data ? [record.id] : entriesOf(record?.data).map(one => one.id))
      tellSaid(entry, saidIn(entry.list!.did).filter(({ what, entry: { id } }) => what === 'edit' && !left.has(id)), 'deleted')
    },
    turnedDown(entry: PendingEntry, item = itemOf(entry)) {
      if (entry.list) return tellSaid(entry, saidIn(entry.list.did), 'other')
      if (item && !over.has(entry) && !deletedAfter(entry)) tellAlone(item)
    },
    stop() {
      save()
      stopped = true
      off()
      unwatch()
      release?.()
    },
  }
}
