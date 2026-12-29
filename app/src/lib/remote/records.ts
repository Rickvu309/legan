import type { SyncedKey } from '../../../../shared/index.ts'
import { fromServer } from '../feed.ts'
import { isData, same } from './stored.ts'
import { FOLDS, MIRRORS, NEWEST_FIRST, ORDER, SYNCED, VALUES } from './keys.ts'

export type Data = Record<string, unknown>

export type Entry = { collection: string; id: string; data: Data }

export type Change = { op: 'put' | 'patch'; collection: string; id: string; data: Data } | { op: 'delete'; collection: string; id: string; data?: undefined }

type Timed = { id: string; at?: unknown } & Data

export const rk = (collection: string, id: string): string => `${collection}\u0000${id}`

export { isData, same } from './stored.ts'

function clone(value: unknown, inArray: boolean): unknown {
  if (value === null) return null
  const type = typeof value
  if (type === 'string' || type === 'boolean') return value
  if (type === 'number') return Number.isFinite(value) ? value : null
  if (type === 'bigint') throw new TypeError('Do not know how to serialize a BigInt')
  if (type !== 'object') return inArray ? null : undefined
  const object = value as { toJSON?: unknown } & Data
  if (typeof object.toJSON === 'function') return clone(object.toJSON(), inArray)
  if (Array.isArray(value)) return value.map(x => clone(x, true))
  const out: Data = {}
  for (const k of Object.keys(object)) {
    const v = clone(object[k], false)
    if (v !== undefined) out[k] = v
  }
  return out
}

export function plain(value: Data): Data
export function plain(value: unknown): unknown
export function plain(value: unknown): unknown {
  return value === undefined ? undefined : clone(value, false)
}

const BACKFILL: Partial<Record<string, readonly string[]>> = { documentTemplates: ['blocks'] }

export type ServerRecord = { collection: string; id: string; data: Data | null; rev: number; deleted?: boolean }

export function backfill(key: string, record: ServerRecord | null | undefined, data: Data | null | undefined): Data | null {
  if (!record || record.deleted || !record.data) return null
  const fill: Data = {}
  for (const f of BACKFILL[key] ?? []) if (!(f in record.data) && data?.[f] !== undefined) fill[f] = plain(data[f])
  return Object.keys(fill).length ? fill : null
}

export const isSyncedKey = (key: string): key is SyncedKey => Object.hasOwn(SYNCED, key)

export function keyOf(collection: string, id: string): SyncedKey | null {
  if (collection === VALUES || collection === ORDER) return isSyncedKey(id) ? id : null
  return isSyncedKey(collection) && SYNCED[collection] !== 'value' ? collection : null
}

function placeAllByTime(list: readonly Timed[], entries: readonly Timed[]): Timed[] {
  const out: Timed[] = []
  const tail: Timed[] = []
  let i = 0
  for (const entry of entries) {
    if (!entry.at) {
      tail.push(entry)
      continue
    }
    const at = entry.at as string
    while (i < list.length && !(list[i]!.at && (list[i]!.at as string) > at)) out.push(list[i++]!)
    if (i < list.length) out.push(entry)
    else tail.push(entry)
  }
  while (i < list.length) out.push(list[i++]!)
  for (const entry of tail) out.push(entry)
  return out
}

const foldedIn = (key: SyncedKey, data: unknown): boolean => !!FOLDS[key] && fromServer(data)
const byTime = (a: Timed, b: Timed) => String(a.at ?? '').localeCompare(String(b.at ?? '')) || a.id.localeCompare(b.id)

export function project(key: SyncedKey, value: unknown): Map<string, Entry> {
  const kind = SYNCED[key]
  const out = new Map<string, Entry>()
  const add = (collection: string, id: string, data: Data) => out.set(rk(collection, id), { collection, id, data })
  if (kind === 'records' && Array.isArray(value)) {
    const ids: string[] = []
    for (const item of value as unknown[]) {
      if (!isData(item) || item['id'] === undefined || item['id'] === null) continue
      const id = String(item['id'])
      if (out.has(rk(key, id))) continue
      ids.push(id)
      add(key, id, item)
    }
    add(ORDER, key, { ids })
  } else if (kind === 'map' && value && typeof value === 'object') {
    for (const [id, entry] of Object.entries(value)) {
      if (entry === undefined) continue
      if (!FOLDS[key] || !Array.isArray(entry)) {
        add(key, id, { value: entry })
        continue
      }
      const own: unknown[] = []
      let folded = 0
      for (const item of entry as unknown[]) {
        if (!isData(item) || !foldedIn(key, item) || item['id'] === undefined || item['id'] === null) {
          own.push(item)
          continue
        }
        const { id: itemId, ...data } = item
        add(key, String(itemId), data)
        folded++
      }
      if (own.length || !folded) add(key, id, { value: own.length === entry.length ? entry : own })
    }
  } else if (kind === 'value' && value !== undefined) {
    if (key === 'workspace' && isData(value) && ('isShared' in value || 'role' in value)) {
      const record = { ...value }
      delete record['isShared']
      delete record['role']
      add(VALUES, key, { value: record })
    } else add(VALUES, key, { value })
    const mirror = (MIRRORS as Partial<Record<SyncedKey, { collection: string; id: string; fields: readonly string[] }>>)[key]
    if (mirror && isData(value)) add(mirror.collection, mirror.id, Object.fromEntries(mirror.fields.filter(f => value[f] !== undefined).map(f => [f, value[f]])))
  }
  return out
}

const EMPTY: Partial<Record<SyncedKey, Data>> = { agentSessions: { activities: [], runs: [] } }

export function assemble(key: SyncedKey, entries: readonly Entry[], current: unknown): unknown {
  const kind = SYNCED[key]
  if (kind === 'value') return entries.find(e => e.collection === VALUES)?.data['value']
  if (kind === 'map') {
    const out: Data = {}
    const folds: Timed[] = []
    for (const e of entries) {
      if (e.collection !== key) continue
      if (foldedIn(key, e.data)) folds.push({ id: e.id, ...e.data })
      else out[e.id] = e.data['value']
    }
    if (!folds.length) return out
    const field = FOLDS[key] as string
    const touched = new Map<string, Timed[]>()
    for (const item of folds.sort(byTime)) {
      const into = String(item[field])
      const list = touched.get(into)
      if (list) list.push(item)
      else touched.set(into, [item])
    }
    for (const [id, items] of touched) {
      const was = out[id]
      out[id] = placeAllByTime(Array.isArray(was) ? (was as Timed[]) : [], items)
    }
    const known = isData(current) ? current : undefined
    for (const id of touched.keys()) {
      const was = known?.[id]
      if (Array.isArray(was) && same(was, out[id])) out[id] = was
    }
    return out
  }
  const ids = entries.find(e => e.collection === ORDER)?.data['ids']
  const order: string[] = Array.isArray(ids) ? (ids as string[]) : []
  const empty = Object.entries(EMPTY[key] ?? {})
  const whole = ({ id, data }: Entry): Data => {
    const absent = empty.filter(([field]) => data[field] === undefined)
    if (data['id'] !== undefined && !absent.length) return data
    return { id, ...data, ...Object.fromEntries(absent) }
  }
  const items = new Map(entries.filter(e => e.collection === key).map(e => [e.id, whole(e)]))
  const known = new Map((Array.isArray(current) ? (current as unknown[]) : []).filter(isData).filter(x => x['id'] !== undefined).map(x => [String(x['id']), x]))
  const reuse = (id: string, data: Data): Data => {
    const was = known.get(id)
    return was && same(was, data) ? was : data
  }
  const out: Data[] = []
  for (const id of order) {
    const data = items.get(id)
    if (data) out.push(reuse(id, data))
  }
  const placed = new Set(order)
  for (const [id, data] of items) if (!placed.has(id)) out.push(reuse(id, data))
  const newest = NEWEST_FIRST[key]
  return newest ? newestFirst(out, newest) : out
}

function newestFirst(list: Data[], field: string): Data[] {
  const dated = list.filter(x => typeof x[field] === 'string')
  if (!dated.length) return list
  const undated = list.filter(x => typeof x[field] !== 'string')
  const order = new Map(list.map((x, i) => [x, i]))
  return [...dated.sort((a, b) => (b[field] as string).localeCompare(a[field] as string) || order.get(a)! - order.get(b)!), ...undated]
}

function singleRecordEdit(prev: readonly unknown[], next: readonly unknown[]): number {
  const index = prev.findIndex((item, i) => item !== next[i])
  if (index === -1) return -1
  const before = prev[index]
  const after = next[index]
  if (!isData(before) || !isData(after)) return -1
  const id = before['id']
  if (typeof id !== 'string' || !id || after['id'] !== id) return -1
  for (let i = 0; i < prev.length; i++) {
    if (i === index) continue
    const other = prev[i]
    if (other !== next[i] || !isData(other) || typeof other['id'] !== 'string' || other['id'] === id) return -1
  }
  return index
}

function singleRecordInsert(key: SyncedKey, prev: readonly unknown[], next: readonly unknown[]): Change[] | null {
  let index = prev.length
  for (let i = 0; i < prev.length; i++) {
    if (prev[i] !== next[i]) {
      index = i
      break
    }
  }
  const added = next[index]
  if (!isData(added)) return null
  const id = added['id']
  if (typeof id !== 'string' || !id) return null
  const seen = new Set<string>([id])
  const ids: string[] = []
  for (let i = 0; i < prev.length; i++) {
    if (i === index) ids.push(id)
    const other = prev[i]
    const target = i < index ? i : i + 1
    if (other !== next[target] || !isData(other)) return null
    const otherId = other['id']
    if (typeof otherId !== 'string' || !otherId || seen.has(otherId)) return null
    seen.add(otherId)
    ids.push(otherId)
  }
  if (index === prev.length) ids.push(id)
  return [
    { op: 'put', collection: key, id, data: plain(added) },
    { op: 'put', collection: ORDER, id: key, data: { ids } },
  ]
}

function singleRecordRemove(key: SyncedKey, prev: readonly unknown[], next: readonly unknown[]): Change[] | null {
  let index = next.length
  for (let i = 0; i < next.length; i++) {
    if (prev[i] !== next[i]) {
      index = i
      break
    }
  }
  const removed = prev[index]
  if (!isData(removed)) return null
  const id = removed['id']
  if (typeof id !== 'string' || !id) return null
  const seen = new Set<string>([id])
  const ids: string[] = []
  for (let i = 0; i < next.length; i++) {
    const other = next[i]
    if (other !== prev[i < index ? i : i + 1] || !isData(other)) return null
    const otherId = other['id']
    if (typeof otherId !== 'string' || !otherId || seen.has(otherId)) return null
    seen.add(otherId)
    ids.push(otherId)
  }
  return [
    { op: 'put', collection: ORDER, id: key, data: { ids } },
    { op: 'delete', collection: key, id },
  ]
}

function changedMapEntries(key: SyncedKey, prev: Data, next: Data): { prev: Data; next: Data } | null {
  const prevSub: Data = {}
  const nextSub: Data = {}
  const changed = new Set<string>()
  for (const k of Object.keys(prev)) {
    if (prev[k] !== next[k]) {
      if (prev[k] !== undefined) prevSub[k] = prev[k]
      if (next[k] !== undefined) nextSub[k] = next[k]
      changed.add(k)
    }
  }
  for (const k of Object.keys(next)) {
    if (!Object.hasOwn(prev, k) && next[k] !== undefined) {
      nextSub[k] = next[k]
      changed.add(k)
    }
  }
  const field = FOLDS[key]
  if (field) {
    for (const k of changed) {
      for (const entry of [prevSub[k], nextSub[k]]) {
        if (!Array.isArray(entry)) continue
        for (const item of entry as unknown[]) {
          if (!isData(item) || !foldedIn(key, item) || item['id'] === undefined || item['id'] === null) continue
          const itemId = String(item['id'])
          if (String(item[field]) !== k) return null
          if (itemId !== k && !changed.has(itemId) && (Object.hasOwn(prev, itemId) || Object.hasOwn(next, itemId))) return null
        }
      }
    }
  }
  return { prev: prevSub, next: nextSub }
}

export function changes(key: SyncedKey, prev: unknown, next: unknown): Change[] {
  if (prev === next) return []
  let prevProj = prev
  let nextProj = next
  if (SYNCED[key] === 'records' && Array.isArray(prev) && Array.isArray(next)) {
    if (prev.length === next.length) {
      const index = singleRecordEdit(prev, next)
      if (index !== -1) {
        prevProj = [prev[index]]
        nextProj = [next[index]]
      }
    } else if (next.length === prev.length + 1) {
      const inserted = singleRecordInsert(key, prev, next)
      if (inserted) return inserted
    } else if (prev.length === next.length + 1) {
      const removed = singleRecordRemove(key, prev, next)
      if (removed) return removed
    }
  } else if (SYNCED[key] === 'map' && isData(prev) && isData(next)) {
    const narrowed = changedMapEntries(key, prev, next)
    if (narrowed) {
      prevProj = narrowed.prev
      nextProj = narrowed.next
    }
  }
  const before = project(key, prevProj)
  const after = project(key, nextProj)
  const out: Change[] = []
  for (const [k, n] of after) {
    const p = before.get(k)
    if (p && (p.data === n.data || same(p.data, n.data))) continue
    if (!p || n.collection === ORDER || n.collection === VALUES || (SYNCED[key] === 'map' && !foldedIn(key, n.data))) {
      out.push({ op: 'put', collection: n.collection, id: n.id, data: plain(n.data) })
      continue
    }
    const removed = Object.keys(p.data).some(f => p.data[f] !== undefined && n.data[f] === undefined)
    if (removed) {
      out.push({ op: 'put', collection: n.collection, id: n.id, data: plain(n.data) })
      continue
    }
    const fields: Data = {}
    for (const f of Object.keys(n.data)) if (n.data[f] !== undefined && !same(p.data[f], n.data[f])) fields[f] = n.data[f]
    out.push({ op: 'patch', collection: n.collection, id: n.id, data: plain(fields) })
  }
  for (const [k, p] of before) {
    if (after.has(k)) continue
    if (FOLDS[key] && isData(next) && next[p.id] !== undefined && 'value' in p.data) out.push({ op: 'put', collection: p.collection, id: p.id, data: { value: [] } })
    else out.push({ op: 'delete', collection: p.collection, id: p.id })
  }
  return out
}
