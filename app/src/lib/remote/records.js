import { fromServer } from '../feed.js'
import { FOLDS, MIRRORS, NEWEST_FIRST, ORDER, SYNCED, VALUES } from './keys.js'

export const rk = (collection, id) => `${collection}\u0000${id}`

export function same(a, b) {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  if (Array.isArray(a)) return a.length === b.length && a.every((x, i) => same(x, b[i]))
  const ka = Object.keys(a).filter(k => a[k] !== undefined)
  const kb = Object.keys(b).filter(k => b[k] !== undefined)
  return ka.length === kb.length && ka.every(k => same(a[k], b[k]))
}

function clone(value, inArray) {
  if (value === null) return null
  const type = typeof value
  if (type === 'string' || type === 'boolean') return value
  if (type === 'number') return Number.isFinite(value) ? value : null
  if (type === 'bigint') throw new TypeError('Do not know how to serialize a BigInt')
  if (type !== 'object') return inArray ? null : undefined
  if (typeof value.toJSON === 'function') return clone(value.toJSON(), inArray)
  if (Array.isArray(value)) return value.map(x => clone(x, true))
  const out = {}
  for (const k of Object.keys(value)) {
    const v = clone(value[k], false)
    if (v !== undefined) out[k] = v
  }
  return out
}

export const plain = value => (value === undefined ? undefined : clone(value, false))

const BACKFILL = { documentTemplates: ['blocks'] }

export function backfill(key, record, data) {
  if (!record || record.deleted || !record.data) return null
  const fill = {}
  for (const f of BACKFILL[key] ?? []) if (!(f in record.data) && data?.[f] !== undefined) fill[f] = plain(data[f])
  return Object.keys(fill).length ? fill : null
}

export function keyOf(collection, id) {
  if (collection === VALUES || collection === ORDER) return SYNCED[id] ? id : null
  return SYNCED[collection] && SYNCED[collection] !== 'value' ? collection : null
}

function placeAllByTime(list, entries) {
  const out = []
  const tail = []
  let i = 0
  for (const entry of entries) {
    if (!entry.at) {
      tail.push(entry)
      continue
    }
    while (i < list.length && !(list[i].at && list[i].at > entry.at)) out.push(list[i++])
    if (i < list.length) out.push(entry)
    else tail.push(entry)
  }
  while (i < list.length) out.push(list[i++])
  for (const entry of tail) out.push(entry)
  return out
}

const foldedIn = (key, data) => FOLDS[key] && fromServer(data)
const byTime = (a, b) => (a.at ?? '').localeCompare(b.at ?? '') || a.id.localeCompare(b.id)

export function project(key, value) {
  const kind = SYNCED[key]
  const out = new Map()
  const add = (collection, id, data) => out.set(rk(collection, id), { collection, id, data })
  if (kind === 'records' && Array.isArray(value)) {
    const ids = []
    for (const item of value) {
      if (!item || typeof item !== 'object' || item.id === undefined || item.id === null) continue
      const id = String(item.id)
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
      const own = []
      let folded = 0
      for (const item of entry) {
        if (!foldedIn(key, item) || item.id === undefined || item.id === null) {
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
    add(VALUES, key, { value })
    const mirror = MIRRORS[key]
    if (mirror && value && typeof value === 'object') add(mirror.collection, mirror.id, Object.fromEntries(mirror.fields.filter(f => value[f] !== undefined).map(f => [f, value[f]])))
  }
  return out
}

export function assemble(key, entries, current) {
  const kind = SYNCED[key]
  if (kind === 'value') return entries.find(e => e.collection === VALUES)?.data?.value
  if (kind === 'map') {
    const out = {}
    const folds = []
    for (const e of entries) {
      if (e.collection !== key) continue
      if (foldedIn(key, e.data)) folds.push({ id: e.id, ...e.data })
      else out[e.id] = e.data.value
    }
    if (!folds.length) return out
    const touched = new Map()
    for (const item of folds.sort(byTime)) {
      const into = String(item[FOLDS[key]])
      const list = touched.get(into)
      if (list) list.push(item)
      else touched.set(into, [item])
    }
    for (const [id, items] of touched) out[id] = placeAllByTime(Array.isArray(out[id]) ? out[id] : [], items)
    for (const id of touched.keys()) {
      const was = current?.[id]
      if (Array.isArray(was) && same(was, out[id])) out[id] = was
    }
    return out
  }
  const order = entries.find(e => e.collection === ORDER)?.data?.ids ?? []
  const items = new Map(entries.filter(e => e.collection === key).map(e => [e.id, e.data.id === undefined ? { id: e.id, ...e.data } : e.data]))
  const known = new Map((Array.isArray(current) ? current : []).filter(x => x && x.id !== undefined).map(x => [String(x.id), x]))
  const reuse = (id, data) => (known.has(id) && same(known.get(id), data) ? known.get(id) : data)
  const out = []
  for (const id of order) if (items.has(id)) out.push(reuse(id, items.get(id)))
  const placed = new Set(order)
  for (const [id, data] of items) if (!placed.has(id)) out.push(reuse(id, data))
  return NEWEST_FIRST[key] ? newestFirst(out, NEWEST_FIRST[key]) : out
}

function newestFirst(list, field) {
  const dated = list.filter(x => typeof x[field] === 'string')
  if (!dated.length) return list
  const undated = list.filter(x => typeof x[field] !== 'string')
  const order = new Map(list.map((x, i) => [x, i]))
  return [...dated.sort((a, b) => b[field].localeCompare(a[field]) || order.get(a) - order.get(b)), ...undated]
}

export function changes(key, prev, next) {
  if (prev === next) return []
  const before = project(key, prev)
  const after = project(key, next)
  const out = []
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
    const fields = {}
    for (const f of Object.keys(n.data)) if (n.data[f] !== undefined && !same(p.data[f], n.data[f])) fields[f] = n.data[f]
    out.push({ op: 'patch', collection: n.collection, id: n.id, data: plain(fields) })
  }
  for (const [k, p] of before) if (!after.has(k)) out.push({ op: 'delete', collection: p.collection, id: p.id })
  return out
}
